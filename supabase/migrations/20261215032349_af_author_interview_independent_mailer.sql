CREATE TABLE public.af_author_interview_mailer_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  token_hash text NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_poll_at timestamptz, last_sent_at timestamptz
);
ALTER TABLE public.af_author_interview_mailer_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.af_author_interview_mailer_config FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.af_author_interview_mailer_config TO service_role;
ALTER TABLE public.af_author_interview_email_outbox
  ADD COLUMN claim_id uuid,
  ADD COLUMN claim_until timestamptz,
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
GRANT UPDATE (claim_id, claim_until, attempt_count, sent_at, gmail_message_id)
  ON public.af_author_interview_email_outbox TO service_role;
CREATE FUNCTION public.af_author_interview_mail_claim(p_claim uuid,p_limit integer,p_source text)
RETURNS TABLE (event_id uuid,author_name text,book_title text,interview_type text,submitted_at timestamptz,photo_count integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_claim IS NULL OR p_source NOT IN ('script','backup') THEN RAISE EXCEPTION 'Invalid mail claim'; END IF;
  IF p_source = 'script' THEN
    UPDATE public.af_author_interview_mailer_config SET last_poll_at = now() WHERE singleton;
    IF NOT FOUND THEN RAISE EXCEPTION 'Mailer is not configured'; END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.af_author_interview_mailer_config c
      WHERE c.last_poll_at >= now() - interval '15 minutes') THEN RETURN; END IF;
  END IF;
  RETURN QUERY
  WITH pending AS (
    SELECT o.event_id FROM public.af_author_interview_email_outbox o
    WHERE o.sent_at IS NULL AND (o.claim_until IS NULL OR o.claim_until < now())
    ORDER BY o.created_at,o.event_id LIMIT least(greatest(coalesce(p_limit,1),1),10)
    FOR UPDATE SKIP LOCKED
  ), leased AS (
    UPDATE public.af_author_interview_email_outbox o
    SET claim_id=p_claim,claim_until=now()+interval '15 minutes',attempt_count=o.attempt_count+1
    FROM pending p WHERE o.event_id=p.event_id
    RETURNING o.event_id,o.author_name,o.book_title,o.interview_type,o.submitted_at,o.photo_count
  ) SELECT l.event_id,l.author_name,l.book_title,l.interview_type,l.submitted_at,l.photo_count FROM leased l;
END;
$$;
CREATE FUNCTION public.af_author_interview_mail_ack(p_claim uuid,p_event uuid,p_message text,p_source text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_claim IS NULL OR p_event IS NULL OR p_source NOT IN ('script','backup')
    OR p_message IS NULL OR p_message !~ '^[A-Za-z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'Invalid mail acknowledgement'; END IF;
  UPDATE public.af_author_interview_email_outbox
  SET sent_at=now(),gmail_message_id=p_message,claim_id=NULL,claim_until=NULL
  WHERE event_id=p_event AND claim_id=p_claim AND sent_at IS NULL;
  IF FOUND THEN
    IF p_source='script' THEN UPDATE public.af_author_interview_mailer_config SET last_sent_at=now() WHERE singleton; END IF;
    RETURN true;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.af_author_interview_email_outbox o WHERE o.event_id=p_event AND o.sent_at IS NOT NULL AND o.gmail_message_id=p_message);
END;
$$;
REVOKE ALL ON FUNCTION public.af_author_interview_mail_claim(uuid,integer,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.af_author_interview_mail_ack(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.af_author_interview_mail_claim(uuid,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.af_author_interview_mail_ack(uuid,uuid,text,text) TO service_role;
