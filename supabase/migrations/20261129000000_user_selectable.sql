ALTER TABLE public.seats
  ADD COLUMN IF NOT EXISTS user_selectable BOOLEAN NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
