-- Isolated author-interview resources. Existing application tables, Auth
-- settings, roles, and Storage policies are not modified by this migration.
-- All RPCs use SECURITY INVOKER and are executable only by service_role.

CREATE TABLE public.af_author_interview_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  allowed_admin_emails text[] NOT NULL DEFAULT '{}',
  allowed_origins text[] NOT NULL DEFAULT '{}',
  app_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.af_author_interviews (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (token ~ '^[a-f0-9]{64}$'),
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 80),
  book_title text NOT NULL CHECK (char_length(book_title) BETWEEN 1 AND 200),
  type text NOT NULL CHECK (type IN ('child', 'adult')),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'draft', 'submitted')),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  archived boolean NOT NULL DEFAULT false
);

CREATE INDEX af_author_interviews_owner_created ON public.af_author_interviews (owner_id, created_at DESC, id);

CREATE TABLE public.af_author_interview_photos (
  id uuid PRIMARY KEY,
  interview_id uuid NOT NULL REFERENCES public.af_author_interviews(id) ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE,
  name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CHECK (size BETWEEN 1 AND 10485760),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX af_author_interview_photos_interview ON public.af_author_interview_photos (interview_id, created_at, id);

CREATE TABLE public.af_author_interview_setup_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.af_author_interview_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.af_author_interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.af_author_interview_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.af_author_interview_setup_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.af_author_interview_config, public.af_author_interviews,
  public.af_author_interview_photos, public.af_author_interview_setup_tokens
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.af_author_interview_config,
  public.af_author_interviews, public.af_author_interview_photos,
  public.af_author_interview_setup_tokens TO service_role;

CREATE FUNCTION public.af_author_interview_error(p_status integer, p_code text, p_message text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'PT' || p_status::text, MESSAGE = p_code, DETAIL = p_message;
END;
$$;

CREATE FUNCTION public.af_author_interview_check_admin(p_owner uuid, p_email text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_owner IS NULL OR p_email IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.af_author_interview_config c,
      unnest(c.allowed_admin_emails) allowed(email)
    WHERE c.singleton AND lower(btrim(allowed.email)) = lower(btrim(p_email))
  ) THEN
    PERFORM public.af_author_interview_error(403, 'ADMIN_FORBIDDEN', '이 계정에는 관리자 권한이 없습니다.');
  END IF;
END;
$$;

CREATE FUNCTION public.af_author_interview_snapshot(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', i.id, 'authorName', i.author_name, 'bookTitle', i.book_title,
    'type', i.type, 'status', i.status, 'token', i.token,
    'questions', i.questions, 'answers', i.answers,
    'createdAt', i.created_at, 'updatedAt', i.updated_at,
    'submittedAt', i.submitted_at, 'revision', i.revision, 'archived', i.archived,
    'photos', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'mime', p.mime, 'size', p.size,
      'storageKey', p.storage_key
    ) ORDER BY p.created_at, p.id)
      FROM public.af_author_interview_photos p WHERE p.interview_id = i.id), '[]'::jsonb)
  ) FROM public.af_author_interviews i WHERE i.id = p_id;
$$;

CREATE FUNCTION public.af_author_interview_list(p_owner uuid, p_email text, p_include_archived boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.af_author_interview_check_admin(p_owner, p_email);
  SELECT COALESCE(jsonb_agg(public.af_author_interview_snapshot(i.id) ORDER BY i.created_at DESC, i.id DESC), '[]'::jsonb)
    INTO result FROM public.af_author_interviews i
    WHERE i.owner_id = p_owner AND (p_include_archived OR NOT i.archived);
  RETURN result;
END;
$$;

CREATE FUNCTION public.af_author_interview_get_owned(p_owner uuid, p_email text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM public.af_author_interview_check_admin(p_owner, p_email);
  IF NOT EXISTS (SELECT 1 FROM public.af_author_interviews WHERE id = p_id AND owner_id = p_owner) THEN
    PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.');
  END IF;
  RETURN public.af_author_interview_snapshot(p_id);
END;
$$;

CREATE FUNCTION public.af_author_interview_create(
  p_owner uuid, p_email text, p_id uuid, p_token text,
  p_author_name text, p_book_title text, p_type text, p_questions jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE initial_answers jsonb; expected_count integer;
BEGIN
  PERFORM public.af_author_interview_check_admin(p_owner, p_email);
  IF p_type NOT IN ('child', 'adult') OR p_type IS NULL THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_TYPE', '어린이 또는 성인 인터뷰 유형을 선택해주세요.');
  END IF;
  IF p_author_name IS NULL OR char_length(btrim(p_author_name)) NOT BETWEEN 1 AND 80
    OR p_book_title IS NULL OR char_length(btrim(p_book_title)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_METADATA', '작가명과 저서명을 확인해주세요.');
  END IF;
  expected_count := CASE WHEN p_type = 'child' THEN 8 ELSE 9 END;
  IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array' THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_QUESTIONS', '질문 양식을 확인해주세요.');
  END IF;
  IF jsonb_array_length(p_questions) != expected_count OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_questions) WITH ORDINALITY q(item, n)
    WHERE q.item->>'id' IS DISTINCT FROM 'q' || q.n::text
      OR jsonb_typeof(q.item->'text') IS DISTINCT FROM 'string'
      OR btrim(q.item->>'text') = ''
  ) THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_QUESTIONS', '질문 양식을 확인해주세요.');
  END IF;
  SELECT jsonb_object_agg(q->>'id', '') INTO initial_answers FROM jsonb_array_elements(p_questions) q;
  INSERT INTO public.af_author_interviews (id, owner_id, token, author_name, book_title, type, questions, answers)
    VALUES (p_id, p_owner, p_token, btrim(p_author_name), btrim(p_book_title), p_type, p_questions, initial_answers);
  RETURN public.af_author_interview_snapshot(p_id);
END;
$$;

CREATE FUNCTION public.af_author_interview_read(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE;
BEGIN
  SELECT * INTO item FROM public.af_author_interviews WHERE token = p_token;
  IF NOT FOUND THEN
    PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다. 전달받은 링크를 확인해주세요.');
  END IF;
  IF item.archived THEN
    PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다. 담당자에게 문의해주세요.');
  END IF;
  RETURN public.af_author_interview_snapshot(item.id);
END;
$$;

CREATE FUNCTION public.af_author_interview_update_owned(p_owner uuid, p_email text, p_id uuid, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE; action text; new_author text; new_book text;
BEGIN
  PERFORM public.af_author_interview_check_admin(p_owner, p_email);
  SELECT * INTO item FROM public.af_author_interviews WHERE id = p_id AND owner_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.'); END IF;
  IF p_patch ? 'action' THEN
    action := p_patch->>'action';
    IF action IN ('archive', 'restore') THEN
      IF item.archived IS DISTINCT FROM (action = 'archive') THEN
        UPDATE public.af_author_interviews SET archived = (action = 'archive'), updated_at = now(), revision = revision + 1 WHERE id = p_id;
      END IF;
    ELSIF action = 'reopen' THEN
      IF item.archived THEN PERFORM public.af_author_interview_error(409, 'INTERVIEW_ARCHIVED', '보관함에서 복원한 뒤 수정 허용을 설정해주세요.'); END IF;
      IF item.status != 'submitted' THEN PERFORM public.af_author_interview_error(409, 'NOT_SUBMITTED', '제출된 인터뷰만 다시 작성하도록 설정할 수 있습니다.'); END IF;
      UPDATE public.af_author_interviews SET status = 'draft', submitted_at = NULL, updated_at = now(), revision = revision + 1 WHERE id = p_id;
    ELSE
      PERFORM public.af_author_interview_error(422, 'INVALID_ACTION', '지원하지 않는 변경 요청입니다.');
    END IF;
    RETURN public.af_author_interview_snapshot(p_id);
  END IF;
  IF item.archived THEN PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다.'); END IF;
  IF item.status = 'submitted' THEN PERFORM public.af_author_interview_error(409, 'INTERVIEW_SUBMITTED', '이미 제출한 인터뷰입니다. 먼저 수정 허용을 설정해주세요.'); END IF;
  IF p_patch ? 'type' AND (p_patch->>'type') IS DISTINCT FROM item.type THEN
    PERFORM public.af_author_interview_error(409, 'TYPE_LOCKED', '인터뷰 유형은 생성 후 변경할 수 없습니다.');
  END IF;
  IF NOT p_patch ? 'authorName' AND NOT p_patch ? 'bookTitle' THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_METADATA', '변경할 작가명 또는 저서명을 입력해주세요.');
  END IF;
  new_author := CASE WHEN p_patch ? 'authorName' THEN btrim(p_patch->>'authorName') ELSE item.author_name END;
  new_book := CASE WHEN p_patch ? 'bookTitle' THEN btrim(p_patch->>'bookTitle') ELSE item.book_title END;
  IF new_author IS NULL OR char_length(new_author) NOT BETWEEN 1 AND 80
    OR new_book IS NULL OR char_length(new_book) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_METADATA', '작가명과 저서명을 확인해주세요.');
  END IF;
  UPDATE public.af_author_interviews SET author_name = new_author, book_title = new_book, updated_at = now(), revision = revision + 1 WHERE id = p_id;
  RETURN public.af_author_interview_snapshot(p_id);
END;
$$;

CREATE FUNCTION public.af_author_interview_save(p_token text, p_answers jsonb, p_revision integer, p_submit boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE; question jsonb; answer text; photo_count integer;
BEGIN
  -- Every author mutation locks this same parent row before changing answers
  -- or photos. That serializes uploads, deletion, final submission and archive.
  SELECT * INTO item FROM public.af_author_interviews WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.'); END IF;
  IF item.archived THEN PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다.'); END IF;
  IF item.status = 'submitted' THEN PERFORM public.af_author_interview_error(409, 'INTERVIEW_SUBMITTED', '이미 제출한 인터뷰입니다. 수정이 필요하면 담당자에게 문의해주세요.'); END IF;
  IF p_revision IS NULL OR p_revision < 0 THEN PERFORM public.af_author_interview_error(422, 'INVALID_REVISION', '저장 상태를 확인해주세요.'); END IF;
  IF item.revision != p_revision THEN PERFORM public.af_author_interview_error(409, 'SAVE_CONFLICT', '다른 화면에서 인터뷰가 변경되었습니다. 현재 답변을 보관한 뒤 최신 내용을 확인해주세요.'); END IF;
  IF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' THEN PERFORM public.af_author_interview_error(422, 'INVALID_ANSWERS', '답변 형식을 확인해주세요.'); END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_answers) k WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(item.questions) q WHERE q->>'id' = k
  )) THEN PERFORM public.af_author_interview_error(422, 'UNKNOWN_QUESTION', '이 인터뷰의 질문에 해당하는 답변만 저장할 수 있습니다.'); END IF;
  FOR question IN SELECT value FROM jsonb_array_elements(item.questions) LOOP
    IF jsonb_typeof(p_answers->(question->>'id')) IS DISTINCT FROM 'string' THEN
      PERFORM public.af_author_interview_error(422, 'MISSING_QUESTION', '모든 질문 항목을 포함해 다시 저장해주세요.');
    END IF;
    answer := p_answers->>(question->>'id');
    IF char_length(answer) > 10000 THEN PERFORM public.af_author_interview_error(422, 'ANSWER_TOO_LONG', '답변은 질문별 10,000자 이내로 입력해주세요.'); END IF;
    IF p_submit AND answer ~ '^[[:space:]]*$' THEN PERFORM public.af_author_interview_error(422, 'ANSWER_REQUIRED', '모든 질문의 답변을 입력해주세요.'); END IF;
  END LOOP;
  IF p_submit THEN
    SELECT count(*) INTO photo_count FROM public.af_author_interview_photos WHERE interview_id = item.id;
    IF photo_count NOT BETWEEN 1 AND 2 THEN PERFORM public.af_author_interview_error(422, 'PHOTOS_REQUIRED', '작가 사진을 1~2장 첨부한 뒤 제출해주세요.'); END IF;
  END IF;
  UPDATE public.af_author_interviews SET answers = p_answers,
    status = CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END,
    submitted_at = CASE WHEN p_submit THEN now() ELSE NULL END,
    updated_at = now(), revision = revision + 1 WHERE id = item.id;
  -- Returned from the same transaction to prevent delayed responses adopting
  -- a newer editor's revision and subsequently overwriting that editor.
  RETURN public.af_author_interview_snapshot(item.id);
END;
$$;

CREATE FUNCTION public.af_author_interview_add_photo(
  p_token text, p_photo_id uuid, p_storage_key text, p_name text, p_mime text, p_size integer
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE; photo_count integer;
BEGIN
  SELECT * INTO item FROM public.af_author_interviews WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.'); END IF;
  IF item.archived THEN PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다.'); END IF;
  IF item.status = 'submitted' THEN PERFORM public.af_author_interview_error(409, 'INTERVIEW_SUBMITTED', '이미 제출한 인터뷰입니다.'); END IF;
  SELECT count(*) INTO photo_count FROM public.af_author_interview_photos WHERE interview_id = item.id;
  IF photo_count >= 2 THEN PERFORM public.af_author_interview_error(422, 'PHOTO_LIMIT', '사진은 최대 2장까지 첨부할 수 있습니다.'); END IF;
  IF p_storage_key IS NULL OR p_storage_key NOT LIKE item.id::text || '/' || p_photo_id::text || '.%' THEN
    PERFORM public.af_author_interview_error(422, 'INVALID_PHOTO_KEY', '사진 저장 경로가 올바르지 않습니다.');
  END IF;
  INSERT INTO public.af_author_interview_photos (id, interview_id, storage_key, name, mime, size)
    VALUES (p_photo_id, item.id, p_storage_key, p_name, p_mime, p_size);
  UPDATE public.af_author_interviews SET status = 'draft', updated_at = now(), revision = revision + 1 WHERE id = item.id;
  RETURN public.af_author_interview_snapshot(item.id);
END;
$$;

CREATE FUNCTION public.af_author_interview_remove_photo(p_token text, p_photo_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE; removed_key text;
BEGIN
  SELECT * INTO item FROM public.af_author_interviews WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.'); END IF;
  IF item.archived THEN PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다.'); END IF;
  IF item.status = 'submitted' THEN PERFORM public.af_author_interview_error(409, 'INTERVIEW_SUBMITTED', '이미 제출한 인터뷰입니다.'); END IF;
  DELETE FROM public.af_author_interview_photos WHERE id = p_photo_id AND interview_id = item.id RETURNING storage_key INTO removed_key;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '사진을 찾을 수 없습니다.'); END IF;
  UPDATE public.af_author_interviews SET status = 'draft', updated_at = now(), revision = revision + 1 WHERE id = item.id;
  RETURN jsonb_build_object('interview', public.af_author_interview_snapshot(item.id), 'storageKey', removed_key);
END;
$$;

CREATE FUNCTION public.af_author_interview_photo(p_token text, p_photo_id uuid, p_owner uuid DEFAULT NULL, p_email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE item public.af_author_interviews%ROWTYPE; photo public.af_author_interview_photos%ROWTYPE;
BEGIN
  SELECT * INTO item FROM public.af_author_interviews WHERE token = p_token;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '인터뷰를 찾을 수 없습니다.'); END IF;
  IF item.archived THEN
    IF p_owner IS NULL OR p_owner != item.owner_id THEN PERFORM public.af_author_interview_error(410, 'INTERVIEW_ARCHIVED', '보관된 인터뷰입니다.'); END IF;
    PERFORM public.af_author_interview_check_admin(p_owner, p_email);
  END IF;
  SELECT * INTO photo FROM public.af_author_interview_photos WHERE id = p_photo_id AND interview_id = item.id;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(404, 'NOT_FOUND', '사진을 찾을 수 없습니다.'); END IF;
  RETURN jsonb_build_object('storageKey', photo.storage_key, 'name', photo.name, 'mime', photo.mime, 'size', photo.size);
END;
$$;

CREATE FUNCTION public.af_author_interview_claim_setup(p_token_hash text, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE setup public.af_author_interview_setup_tokens%ROWTYPE; config public.af_author_interview_config%ROWTYPE;
BEGIN
  SELECT * INTO config FROM public.af_author_interview_config WHERE singleton;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM unnest(config.allowed_admin_emails) allowed(email) WHERE lower(btrim(allowed.email)) = lower(btrim(p_email))) THEN
    PERFORM public.af_author_interview_error(403, 'SETUP_REJECTED', '초기 설정 요청을 확인할 수 없습니다.');
  END IF;
  -- Atomic consume: two requests with the same setup token cannot both succeed.
  UPDATE public.af_author_interview_setup_tokens SET used_at = now()
    WHERE token_hash = p_token_hash AND lower(email) = lower(btrim(p_email))
      AND used_at IS NULL AND expires_at > now()
    RETURNING * INTO setup;
  IF NOT FOUND THEN PERFORM public.af_author_interview_error(403, 'SETUP_REJECTED', '초기 설정 링크가 만료되었거나 이미 사용되었습니다.'); END IF;
  RETURN jsonb_build_object('email', setup.email, 'appUrl', config.app_url);
END;
$$;

-- Explicitly undo Postgres's default PUBLIC function EXECUTE grant. This
-- narrowly targets only functions created by this migration, not other apps.
REVOKE ALL ON FUNCTION public.af_author_interview_error(integer,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_check_admin(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_snapshot(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_list(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_get_owned(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_create(uuid,text,uuid,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_read(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_update_owned(uuid,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_save(text,jsonb,integer,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_add_photo(text,uuid,text,text,text,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_remove_photo(text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_photo(text,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_claim_setup(text,text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.af_author_interview_error(integer,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_check_admin(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_snapshot(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_list(uuid,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_get_owned(uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_create(uuid,text,uuid,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_read(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_update_owned(uuid,text,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_save(text,jsonb,integer,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_add_photo(text,uuid,text,text,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_remove_photo(text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_photo(text,uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_claim_setup(text,text) TO service_role;
