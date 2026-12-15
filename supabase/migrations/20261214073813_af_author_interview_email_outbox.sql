CREATE TABLE public.af_author_interview_email_outbox (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id uuid NOT NULL,
  submission_revision integer NOT NULL CHECK (submission_revision >= 0),
  author_name text NOT NULL, book_title text NOT NULL,
  interview_type text NOT NULL CHECK (interview_type IN ('child','adult')),
  submitted_at timestamptz NOT NULL,
  photo_count integer NOT NULL CHECK (photo_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz, gmail_message_id text,
  UNIQUE(interview_id, submission_revision)
);
ALTER TABLE public.af_author_interview_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.af_author_interview_email_outbox FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.af_author_interview_email_outbox TO service_role;
CREATE INDEX af_author_interview_email_outbox_pending ON public.af_author_interview_email_outbox(created_at) WHERE sent_at IS NULL;
CREATE FUNCTION public.af_author_interview_queue_email()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.af_author_interview_email_outbox(interview_id,submission_revision,author_name,book_title,interview_type,submitted_at,photo_count)
  VALUES (NEW.id, NEW.revision, NEW.author_name, NEW.book_title, NEW.type, NEW.submitted_at,
    (SELECT count(*)::integer FROM public.af_author_interview_photos WHERE interview_id = NEW.id))
  ON CONFLICT (interview_id, submission_revision) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.af_author_interview_queue_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.af_author_interview_queue_email() TO service_role;
CREATE TRIGGER af_author_interview_queue_email_after_submit
AFTER UPDATE OF status ON public.af_author_interviews
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM 'submitted' AND NEW.status = 'submitted' AND NEW.submitted_at IS NOT NULL)
EXECUTE FUNCTION public.af_author_interview_queue_email();
