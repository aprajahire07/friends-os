export const SUPABASE_SQL_SCHEMA = `-- FRIEND OS - Complete PostgreSQL Migration Script for Supabase
-- Execute this entire script in your Supabase SQL Editor (SQL Editor -> New Query -> Run)

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Function to handle updated_at timestamps
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Cleanup for deprecated/removed features
DROP TABLE IF EXISTS public.exam_papers CASCADE;
DROP TABLE IF EXISTS public.exam_subjects CASCADE;
DELETE FROM storage.buckets WHERE id = 'exam-papers';

-- 1. PROFILES TABLE
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  avatar_url TEXT,
  birthday DATE,
  college TEXT DEFAULT 'GHRCEMN',
  course_branch TEXT DEFAULT 'Computer Science & Engineering',
  semester INT DEFAULT 3,
  role TEXT DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  status TEXT DEFAULT 'available',
  custom_status TEXT,
  status_emoji TEXT DEFAULT '🟢',
  status_preset TEXT DEFAULT '🟢 Available',
  status_expires_at TIMESTAMPTZ,
  current_location TEXT,
  payment_qr_url TEXT,
  upi_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure all columns exist if table was created in older schema
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS birthday DATE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS college TEXT DEFAULT 'GHRCEMN';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS course_branch TEXT DEFAULT 'Computer Science & Engineering';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS semester INT DEFAULT 3;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'member';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'available';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_status TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status_emoji TEXT DEFAULT '🟢';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status_preset TEXT DEFAULT '🟢 Available';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status_expires_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS current_location TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS payment_qr_url TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS upi_id TEXT;

-- 1.1 USER SETTINGS TABLE (Auto-logout & Privacy)
CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  auto_logout_enabled BOOLEAN DEFAULT FALSE,
  auto_logout_seconds INTEGER DEFAULT 0,
  logout_on_leave_enabled BOOLEAN DEFAULT FALSE,
  hide_sensitive_information BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Trigger to prevent modifying birthday after initial creation
CREATE OR REPLACE FUNCTION prevent_birthday_update()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.birthday IS NOT NULL 
     AND OLD.birthday <> '2004-09-15'::DATE 
     AND OLD.birthday IS DISTINCT FROM NEW.birthday THEN
    RAISE EXCEPTION 'Birthday is permanent and cannot be modified after initial creation.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tr_prevent_birthday_update ON public.profiles;
CREATE TRIGGER tr_prevent_birthday_update
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION prevent_birthday_update();

-- Bulletproof Trigger to auto-create profile on auth.users signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_raw_username TEXT;
  v_username TEXT;
  v_full_name TEXT;
  v_birthday DATE;
  v_college TEXT;
  v_course TEXT;
  v_semester INT;
  v_conflict_count INT := 0;
BEGIN
  -- 1. Extract full_name safely
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(NEW.email, '@', 1));
  IF v_full_name IS NULL OR v_full_name = '' THEN
    v_full_name := 'Friend';
  END IF;

  -- 2. Extract and sanitize username, ensure uniqueness
  v_raw_username := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'username'), ''), SPLIT_PART(NEW.email, '@', 1));
  IF v_raw_username IS NULL OR v_raw_username = '' THEN
    v_raw_username := 'user_' || SUBSTRING(REPLACE(NEW.id::text, '-', ''), 1, 6);
  END IF;
  
  v_username := LOWER(REGEXP_REPLACE(v_raw_username, '[^a-zA-Z0-9_]', '', 'g'));
  IF v_username = '' THEN
    v_username := 'user_' || SUBSTRING(REPLACE(NEW.id::text, '-', ''), 1, 6);
  END IF;

  -- Check if username already exists in profiles
  SELECT COUNT(*) INTO v_conflict_count FROM public.profiles WHERE username = v_username AND id <> NEW.id;
  IF v_conflict_count > 0 THEN
    v_username := v_username || '_' || SUBSTRING(REPLACE(NEW.id::text, '-', ''), 1, 4);
  END IF;

  -- 3. Safely parse birthday
  BEGIN
    IF NEW.raw_user_meta_data->>'birthday' IS NOT NULL AND TRIM(NEW.raw_user_meta_data->>'birthday') <> '' THEN
      v_birthday := (NEW.raw_user_meta_data->>'birthday')::DATE;
    ELSE
      v_birthday := '2004-09-15'::DATE;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_birthday := '2004-09-15'::DATE;
  END;

  -- 4. Safely parse college & course
  v_college := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'college'), ''), 'GHRCEMN');
  v_course := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'course_branch'), ''), 'Computer Science & Engineering');

  -- 5. Safely parse semester
  BEGIN
    IF NEW.raw_user_meta_data->>'semester' IS NOT NULL AND TRIM(NEW.raw_user_meta_data->>'semester') <> '' THEN
      v_semester := (NEW.raw_user_meta_data->>'semester')::INT;
    ELSE
      v_semester := 3;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_semester := 3;
  END;

  -- 6. Insert profile safely
  BEGIN
    INSERT INTO public.profiles (
      id,
      email,
      full_name,
      username,
      birthday,
      college,
      course_branch,
      semester,
      role,
      status,
      status_emoji,
      status_preset
    )
    VALUES (
      NEW.id,
      NEW.email,
      v_full_name,
      v_username,
      v_birthday,
      v_college,
      v_course,
      v_semester,
      'member',
      'available',
      '🟢',
      '🟢 Available'
    )
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email,
      full_name = COALESCE(NULLIF(profiles.full_name, ''), EXCLUDED.full_name),
      updated_at = NOW();
  EXCEPTION WHEN OTHERS THEN
    -- Fallback minimal insert
    BEGIN
      INSERT INTO public.profiles (id, email, full_name, username)
      VALUES (NEW.id, NEW.email, v_full_name, v_username || '_' || SUBSTRING(REPLACE(NEW.id::text, '-', ''), 1, 4))
      ON CONFLICT (id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'handle_new_user profile fallback failed: %', SQLERRM;
    END;
  END;

  -- 7. Initialize default user settings if table exists
  BEGIN
    INSERT INTO public.user_settings (user_id, auto_logout_enabled, auto_logout_seconds, logout_on_leave_enabled, hide_sensitive_information)
    VALUES (NEW.id, false, 0, false, false)
    ON CONFLICT (user_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Absolute safeguard: Never let the trigger abort the signup!
  RAISE WARNING 'handle_new_user outer error: %', SQLERRM;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, pg_temp;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 2. GROUP SYSTEM & FRIENDSHIPS
CREATE TABLE IF NOT EXISTS public.friend_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  description TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending')),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(group_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.friendships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  friend_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'accepted' CHECK (status IN ('pending', 'accepted', 'blocked')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, friend_id),
  CHECK (user_id <> friend_id)
);

-- 3. CHAT DATABASE
CREATE TABLE IF NOT EXISTS public.chat_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name IN ('general', 'college', 'plans', 'memories', 'random')),
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES public.chat_channels(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'general',
  sender_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  media_url TEXT,
  reply_to_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure recipient_id column exists on existing installations
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS recipient_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_category_check;

CREATE TABLE IF NOT EXISTS public.message_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(message_id, user_id, emoji)
);

CREATE TABLE IF NOT EXISTS public.message_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'general',
  last_read_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, category)
);

-- 4. EXPENSES & LOANS DATABASE
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE SET NULL,
  paid_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  expense_date DATE DEFAULT CURRENT_DATE,
  category TEXT NOT NULL DEFAULT 'other',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.expense_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID REFERENCES public.expenses(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  share_amount NUMERIC NOT NULL CHECK (share_amount >= 0),
  paid_status BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'payment_claimed', 'settled')),
  claimed_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  UNIQUE(expense_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE SET NULL,
  lender_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  borrower_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Other',
  loan_date DATE DEFAULT CURRENT_DATE,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'payment_claimed', 'paid')),
  claimed_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CHECK (lender_id <> borrower_id)
);

CREATE TABLE IF NOT EXISTS public.loan_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id UUID REFERENCES public.loans(id) ON DELETE CASCADE,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  paid_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  payment_date TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. PAYMENT QR
CREATE TABLE IF NOT EXISTS public.payment_qr (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. PLANS & POLLS
CREATE TABLE IF NOT EXISTS public.plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  location TEXT NOT NULL,
  plan_date DATE NOT NULL,
  start_time TIME NOT NULL,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'upcoming', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.plan_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID REFERENCES public.plans(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'going' CHECK (status IN ('going', 'maybe', 'not_going', 'joined', 'declined')),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(plan_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES public.plans(id) ON DELETE CASCADE,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  allow_multiple BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.poll_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID REFERENCES public.polls(id) ON DELETE CASCADE,
  option_text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.poll_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID REFERENCES public.polls(id) ON DELETE CASCADE,
  option_id UUID REFERENCES public.poll_options(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(poll_id, user_id)
);

-- 7. MEMORIES & MEDIA & TAGS
CREATE TABLE IF NOT EXISTS public.memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  caption TEXT NOT NULL,
  memory_date DATE NOT NULL,
  location TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.memory_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  memory_id UUID REFERENCES public.memories(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  media_type TEXT DEFAULT 'image',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.memory_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  memory_id UUID REFERENCES public.memories(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(memory_id, user_id)
);

-- 8. BORROWED ITEMS
CREATE TABLE IF NOT EXISTS public.borrowed_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  borrower_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_name TEXT NOT NULL,
  description TEXT,
  borrowed_date DATE DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  returned_date DATE,
  status TEXT DEFAULT 'borrowed' CHECK (status IN ('borrowed', 'returned')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. IMPORTANT DATES
CREATE TABLE IF NOT EXISTS public.important_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID REFERENCES public.friend_groups(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  date DATE NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('birthday', 'friendship', 'trip', 'custom', 'anniversary')),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. COLLEGES, TIMETABLE & DATE-BASED ATTENDANCE
CREATE TABLE IF NOT EXISTS public.colleges (
  id TEXT PRIMARY KEY, -- e.g. 'GHRCE_SEM3_SECTION_A', 'SKILLTECH_SEM3_SECTION_A'
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  branch TEXT NOT NULL,
  semester INT NOT NULL,
  section TEXT NOT NULL DEFAULT 'A',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.academic_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  target_attendance INT DEFAULT 75
);

CREATE TABLE IF NOT EXISTS public.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.timetable_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  semester INT NOT NULL,
  section TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.timetable_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timetable_profile_id UUID REFERENCES public.timetable_profiles(id) ON DELETE CASCADE,
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  room TEXT,
  faculty TEXT,
  is_academic BOOLEAN DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.special_college_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  title TEXT NOT NULL,
  type TEXT CHECK (type IN ('holiday', 'exam', 'no_classes', 'special_event')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  timetable_entry_id UUID REFERENCES public.timetable_entries(id) ON DELETE SET NULL,
  attendance_date DATE NOT NULL,
  slot_time TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('attended', 'absent', 'cancelled')),
  marked_at TIMESTAMPTZ DEFAULT NOW(),
  marked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, attendance_date, slot_time)
);

CREATE TABLE IF NOT EXISTS public.class_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_id TEXT REFERENCES public.colleges(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  slot_time TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  reported_by_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  reported_by_name TEXT NOT NULL,
  status TEXT DEFAULT 'reported' CHECK (status IN ('reported', 'confirmed', 'rejected')),
  confirmed_by_user_ids UUID[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. DISAPPEARING SNAPS
CREATE TABLE IF NOT EXISTS public.snaps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  caption TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  opened_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  status TEXT DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'opened', 'expired'))
);

-- 12. NOTIFICATIONS
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('message', 'mention', 'snap', 'snap_opened', 'expense', 'payment', 'plan', 'poll', 'birthday', 'borrowed', 'attendance', 'college')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_id UUID,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. GROUP NOTES & STUDY MATERIALS
CREATE TABLE IF NOT EXISTS public.notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  caption TEXT NOT NULL,
  is_password_protected BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.note_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES public.notes(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size BIGINT,
  display_order INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Secure Password Verification RPC (Server-side & Supabase Client RPC)
CREATE OR REPLACE FUNCTION public.verify_note_password(p_note_id UUID, p_password TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  v_hash TEXT;
  v_protected BOOLEAN;
BEGIN
  SELECT password_hash, is_password_protected
  INTO v_hash, v_protected
  FROM public.notes
  WHERE id = p_note_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF NOT v_protected THEN
    RETURN TRUE;
  END IF;

  IF v_hash IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN v_hash = encode(digest(p_password, 'sha256'), 'hex');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 14. APP SETTINGS & SECURITY (Admin Controlled Memories Lock & Passcode)
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- INDEXES
CREATE INDEX IF NOT EXISTS idx_group_members_group_user ON public.group_members(group_id, user_id);
CREATE INDEX IF NOT EXISTS idx_messages_group_channel ON public.messages(group_id, channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON public.attendance(user_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_class_reports_college_date ON public.class_reports(college_id, date);
CREATE INDEX IF NOT EXISTS idx_plans_group_date ON public.plans(group_id, plan_date);
CREATE INDEX IF NOT EXISTS idx_expenses_group ON public.expenses(group_id);
CREATE INDEX IF NOT EXISTS idx_loans_users ON public.loans(lender_id, borrower_id);
CREATE INDEX IF NOT EXISTS idx_snaps_receiver ON public.snaps(receiver_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notes_uploaded_by ON public.notes(uploaded_by);
CREATE INDEX IF NOT EXISTS idx_notes_created_at ON public.notes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_note_files_note_id ON public.note_files(note_id);

-- ROW LEVEL SECURITY (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_qr ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.borrowed_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.important_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colleges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetable_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timetable_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.special_college_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

-- POLICIES
DROP POLICY IF EXISTS "Profiles select" ON public.profiles;
CREATE POLICY "Profiles select" ON public.profiles FOR SELECT USING (true);
DROP POLICY IF EXISTS "Profiles insert" ON public.profiles;
CREATE POLICY "Profiles insert" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id OR auth.role() = 'service_role');
DROP POLICY IF EXISTS "Profiles update" ON public.profiles;
CREATE POLICY "Profiles update" ON public.profiles FOR UPDATE USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can view their own settings" ON public.user_settings;
CREATE POLICY "Users can view their own settings" ON public.user_settings FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can insert their own settings" ON public.user_settings;
CREATE POLICY "Users can insert their own settings" ON public.user_settings FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own settings" ON public.user_settings;
CREATE POLICY "Users can update their own settings" ON public.user_settings FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Groups select" ON public.friend_groups;
CREATE POLICY "Groups select" ON public.friend_groups FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Groups insert" ON public.friend_groups;
CREATE POLICY "Groups insert" ON public.friend_groups FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Group members select" ON public.group_members;
CREATE POLICY "Group members select" ON public.group_members FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Group members insert" ON public.group_members;
CREATE POLICY "Group members insert" ON public.group_members FOR INSERT WITH CHECK (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Group members update" ON public.group_members;
CREATE POLICY "Group members update" ON public.group_members FOR UPDATE USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Friendships select" ON public.friendships;
CREATE POLICY "Friendships select" ON public.friendships FOR SELECT USING (auth.uid() = user_id OR auth.uid() = friend_id OR auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Friendships insert" ON public.friendships;
CREATE POLICY "Friendships insert" ON public.friendships FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Friendships update" ON public.friendships;
CREATE POLICY "Friendships update" ON public.friendships FOR UPDATE USING (auth.uid() = user_id OR auth.uid() = friend_id);
DROP POLICY IF EXISTS "Friendships delete" ON public.friendships;
CREATE POLICY "Friendships delete" ON public.friendships FOR DELETE USING (auth.uid() = user_id OR auth.uid() = friend_id);

DROP POLICY IF EXISTS "Channels select" ON public.chat_channels;
CREATE POLICY "Channels select" ON public.chat_channels FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Messages select" ON public.messages;
CREATE POLICY "Messages select" ON public.messages FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Messages insert" ON public.messages;
CREATE POLICY "Messages insert" ON public.messages FOR INSERT WITH CHECK (auth.uid() = sender_id);
DROP POLICY IF EXISTS "Messages update" ON public.messages;
CREATE POLICY "Messages update" ON public.messages FOR UPDATE USING (auth.uid() = sender_id);
DROP POLICY IF EXISTS "Messages delete" ON public.messages;
CREATE POLICY "Messages delete" ON public.messages FOR DELETE USING (auth.uid() = sender_id);

DROP POLICY IF EXISTS "Message reactions select" ON public.message_reactions;
CREATE POLICY "Message reactions select" ON public.message_reactions FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Message reactions insert" ON public.message_reactions;
CREATE POLICY "Message reactions insert" ON public.message_reactions FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Message reactions delete" ON public.message_reactions;
CREATE POLICY "Message reactions delete" ON public.message_reactions FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Message reads select" ON public.message_reads;
CREATE POLICY "Message reads select" ON public.message_reads FOR SELECT USING (auth.uid() = user_id OR auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Message reads insert/update" ON public.message_reads;
CREATE POLICY "Message reads insert/update" ON public.message_reads FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Expenses select" ON public.expenses;
CREATE POLICY "Expenses select" ON public.expenses FOR SELECT USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Expenses insert" ON public.expenses;
CREATE POLICY "Expenses insert" ON public.expenses FOR INSERT WITH CHECK (auth.uid() = paid_by OR auth.role() = 'authenticated' OR auth.role() = 'anon');
DROP POLICY IF EXISTS "Expenses update" ON public.expenses;
CREATE POLICY "Expenses update" ON public.expenses FOR UPDATE USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Expenses delete" ON public.expenses;
CREATE POLICY "Expenses delete" ON public.expenses FOR DELETE USING (auth.uid() = paid_by OR auth.role() = 'authenticated' OR auth.role() = 'anon');

DROP POLICY IF EXISTS "Expense participants select" ON public.expense_participants;
CREATE POLICY "Expense participants select" ON public.expense_participants FOR SELECT USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Expense participants insert" ON public.expense_participants;
CREATE POLICY "Expense participants insert" ON public.expense_participants FOR INSERT WITH CHECK (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Expense participants update" ON public.expense_participants;
CREATE POLICY "Expense participants update" ON public.expense_participants FOR UPDATE USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Expense participants delete" ON public.expense_participants;
CREATE POLICY "Expense participants delete" ON public.expense_participants FOR DELETE USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Loans select" ON public.loans;
CREATE POLICY "Loans select" ON public.loans FOR SELECT USING (auth.uid() = lender_id OR auth.uid() = borrower_id OR auth.role() = 'authenticated' OR auth.role() = 'anon');
DROP POLICY IF EXISTS "Loans insert" ON public.loans;
CREATE POLICY "Loans insert" ON public.loans FOR INSERT WITH CHECK (auth.uid() = lender_id OR auth.uid() = borrower_id OR auth.role() = 'authenticated' OR auth.role() = 'anon');
DROP POLICY IF EXISTS "Loans update" ON public.loans;
CREATE POLICY "Loans update" ON public.loans FOR UPDATE USING (auth.uid() = lender_id OR auth.uid() = borrower_id OR auth.role() = 'authenticated' OR auth.role() = 'anon');
DROP POLICY IF EXISTS "Loans delete" ON public.loans;
CREATE POLICY "Loans delete" ON public.loans FOR DELETE USING (auth.uid() = lender_id OR auth.uid() = borrower_id OR auth.role() = 'authenticated' OR auth.role() = 'anon');

DROP POLICY IF EXISTS "Loan payments select" ON public.loan_payments;
CREATE POLICY "Loan payments select" ON public.loan_payments FOR SELECT USING (auth.role() = 'authenticated' OR auth.role() = 'anon' OR auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS "Loan payments insert" ON public.loan_payments;
CREATE POLICY "Loan payments insert" ON public.loan_payments FOR INSERT WITH CHECK (auth.uid() = paid_by OR auth.role() = 'authenticated' OR auth.role() = 'anon');

DROP POLICY IF EXISTS "Payment QR select" ON public.payment_qr;
CREATE POLICY "Payment QR select" ON public.payment_qr FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Payment QR insert/update" ON public.payment_qr;
CREATE POLICY "Payment QR insert/update" ON public.payment_qr FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Plans select" ON public.plans;
CREATE POLICY "Plans select" ON public.plans FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Plans insert" ON public.plans;
CREATE POLICY "Plans insert" ON public.plans FOR INSERT WITH CHECK (auth.uid() = creator_id);
DROP POLICY IF EXISTS "Plans update" ON public.plans;
CREATE POLICY "Plans update" ON public.plans FOR UPDATE USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Plan participants select" ON public.plan_participants;
CREATE POLICY "Plan participants select" ON public.plan_participants FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Plan participants insert/update" ON public.plan_participants;
CREATE POLICY "Plan participants insert/update" ON public.plan_participants FOR ALL USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Polls select" ON public.polls;
CREATE POLICY "Polls select" ON public.polls FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Poll options select" ON public.poll_options;
CREATE POLICY "Poll options select" ON public.poll_options FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Poll votes select" ON public.poll_votes;
CREATE POLICY "Poll votes select" ON public.poll_votes FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Poll votes insert" ON public.poll_votes;
CREATE POLICY "Poll votes insert" ON public.poll_votes FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Poll votes update" ON public.poll_votes;
CREATE POLICY "Poll votes update" ON public.poll_votes FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Memories select" ON public.memories;
CREATE POLICY "Memories select" ON public.memories FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Memories insert" ON public.memories;
CREATE POLICY "Memories insert" ON public.memories FOR INSERT WITH CHECK (auth.uid() = creator_id);
DROP POLICY IF EXISTS "Memory media select" ON public.memory_media;
CREATE POLICY "Memory media select" ON public.memory_media FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Memory media insert" ON public.memory_media;
CREATE POLICY "Memory media insert" ON public.memory_media FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Borrowed select" ON public.borrowed_items;
CREATE POLICY "Borrowed select" ON public.borrowed_items FOR SELECT USING (auth.uid() = owner_id OR auth.uid() = borrower_id OR auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Borrowed insert" ON public.borrowed_items;
CREATE POLICY "Borrowed insert" ON public.borrowed_items FOR INSERT WITH CHECK (auth.uid() = owner_id OR auth.uid() = borrower_id);
DROP POLICY IF EXISTS "Borrowed update" ON public.borrowed_items;
CREATE POLICY "Borrowed update" ON public.borrowed_items FOR UPDATE USING (auth.uid() = owner_id OR auth.uid() = borrower_id);

DROP POLICY IF EXISTS "Important dates select" ON public.important_dates;
CREATE POLICY "Important dates select" ON public.important_dates FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Important dates insert" ON public.important_dates;
CREATE POLICY "Important dates insert" ON public.important_dates FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Colleges select" ON public.colleges;
CREATE POLICY "Colleges select" ON public.colleges FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Timetables select" ON public.timetable_entries;
CREATE POLICY "Timetables select" ON public.timetable_entries FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Attendance select" ON public.attendance;
CREATE POLICY "Attendance select" ON public.attendance FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Attendance insert" ON public.attendance;
CREATE POLICY "Attendance insert" ON public.attendance FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Attendance update" ON public.attendance;
CREATE POLICY "Attendance update" ON public.attendance FOR UPDATE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Class reports select" ON public.class_reports;
CREATE POLICY "Class reports select" ON public.class_reports FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Class reports insert" ON public.class_reports;
CREATE POLICY "Class reports insert" ON public.class_reports FOR INSERT WITH CHECK (auth.uid() = reported_by_user_id);
DROP POLICY IF EXISTS "Class reports update" ON public.class_reports;
CREATE POLICY "Class reports update" ON public.class_reports FOR UPDATE USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Snaps access" ON public.snaps;
CREATE POLICY "Snaps access" ON public.snaps FOR ALL USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "Notifications select" ON public.notifications;
CREATE POLICY "Notifications select" ON public.notifications FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Notifications insert" ON public.notifications;
CREATE POLICY "Notifications insert" ON public.notifications FOR INSERT WITH CHECK (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Notifications update" ON public.notifications;
CREATE POLICY "Notifications update" ON public.notifications FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Notifications delete" ON public.notifications;
CREATE POLICY "Notifications delete" ON public.notifications FOR DELETE USING (auth.uid() = user_id);

-- NOTES & NOTE FILES RLS POLICIES
DROP POLICY IF EXISTS "Notes select" ON public.notes;
CREATE POLICY "Notes select" ON public.notes FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Notes insert" ON public.notes;
CREATE POLICY "Notes insert" ON public.notes FOR INSERT WITH CHECK (
  auth.uid() = uploaded_by OR 
  (auth.jwt()->>'email' = 'aprajahire07@gmail.com')
);

DROP POLICY IF EXISTS "Notes update" ON public.notes;
CREATE POLICY "Notes update" ON public.notes FOR UPDATE USING (
  auth.uid() = uploaded_by OR 
  (auth.jwt()->>'email' = 'aprajahire07@gmail.com') OR
  EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
);

DROP POLICY IF EXISTS "Notes delete" ON public.notes;
CREATE POLICY "Notes delete" ON public.notes FOR DELETE USING (
  auth.uid() = uploaded_by OR 
  (auth.jwt()->>'email' = 'aprajahire07@gmail.com') OR
  EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
);

DROP POLICY IF EXISTS "Note files select" ON public.note_files;
CREATE POLICY "Note files select" ON public.note_files FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Note files insert" ON public.note_files;
CREATE POLICY "Note files insert" ON public.note_files FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Note files update" ON public.note_files;
CREATE POLICY "Note files update" ON public.note_files FOR UPDATE USING (
  EXISTS (
    SELECT 1 FROM public.notes 
    WHERE notes.id = note_files.note_id 
    AND (
      notes.uploaded_by = auth.uid() OR 
      (auth.jwt()->>'email' = 'aprajahire07@gmail.com') OR 
      EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
    )
  )
);

DROP POLICY IF EXISTS "Note files delete" ON public.note_files;
CREATE POLICY "Note files delete" ON public.note_files FOR DELETE USING (
  EXISTS (
    SELECT 1 FROM public.notes 
    WHERE notes.id = note_files.note_id 
    AND (
      notes.uploaded_by = auth.uid() OR 
      (auth.jwt()->>'email' = 'aprajahire07@gmail.com') OR 
      EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
    )
  )
);

DROP POLICY IF EXISTS "App settings read" ON public.app_settings;
CREATE POLICY "App settings read" ON public.app_settings FOR SELECT USING (true);
DROP POLICY IF EXISTS "App settings write" ON public.app_settings;
CREATE POLICY "App settings write" ON public.app_settings FOR ALL USING (auth.role() = 'authenticated');

-- Default Seed for Memories Lock (Unlocked by default, default passcode 0000 sha256)
INSERT INTO public.app_settings (key, value)
VALUES ('memories_lock', '{"locked": false, "passcode_hash": "4a7d1ed414474e4033ac29ccb8653d9b"}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ENABLE REPLICA IDENTITY FULL FOR COMPLETE REALTIME PAYLOADS
ALTER TABLE public.profiles REPLICA IDENTITY FULL;
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.message_reactions REPLICA IDENTITY FULL;
ALTER TABLE public.loans REPLICA IDENTITY FULL;
ALTER TABLE public.expenses REPLICA IDENTITY FULL;
ALTER TABLE public.expense_participants REPLICA IDENTITY FULL;
ALTER TABLE public.plans REPLICA IDENTITY FULL;
ALTER TABLE public.plan_participants REPLICA IDENTITY FULL;
ALTER TABLE public.polls REPLICA IDENTITY FULL;
ALTER TABLE public.poll_votes REPLICA IDENTITY FULL;
ALTER TABLE public.memories REPLICA IDENTITY FULL;
ALTER TABLE public.memory_media REPLICA IDENTITY FULL;
ALTER TABLE public.borrowed_items REPLICA IDENTITY FULL;
ALTER TABLE public.attendance REPLICA IDENTITY FULL;
ALTER TABLE public.class_reports REPLICA IDENTITY FULL;
ALTER TABLE public.snaps REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;
ALTER TABLE public.notes REPLICA IDENTITY FULL;
ALTER TABLE public.note_files REPLICA IDENTITY FULL;
ALTER TABLE public.friendships REPLICA IDENTITY FULL;
ALTER TABLE public.app_settings REPLICA IDENTITY FULL;
ALTER TABLE public.user_settings REPLICA IDENTITY FULL;

-- ENABLE REALTIME FOR ALL FRIEND OS TABLES
DO $
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE 
      public.profiles,
      public.friend_groups,
      public.group_members,
      public.friendships,
      public.chat_channels,
      public.messages,
      public.message_reactions,
      public.expenses,
      public.expense_participants,
      public.loans,
      public.payment_qr,
      public.plans,
      public.plan_participants,
      public.polls,
      public.poll_options,
      public.poll_votes,
      public.memories,
      public.memory_media,
      public.borrowed_items,
      public.important_dates,
      public.colleges,
      public.timetable_entries,
      public.attendance,
      public.class_reports,
      public.snaps,
      public.notifications,
      public.notes,
      public.note_files,
      public.app_settings,
      public.user_settings;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
  END;
END $;

-- STORAGE BUCKETS SETUP
INSERT INTO storage.buckets (id, name, public) VALUES 
  ('avatars', 'avatars', true),
  ('memories', 'memories', true),
  ('chat-media', 'chat-media', true),
  ('payment-qr', 'payment-qr', true),
  ('snaps', 'snaps', false),
  ('notes', 'notes', true),
  ('study-notes', 'study-notes', true),
  ('friend-os-files', 'friend-os-files', true)
ON CONFLICT (id) DO NOTHING;

-- STORAGE POLICIES
DROP POLICY IF EXISTS "Public Read Avatars" ON storage.objects;
CREATE POLICY "Public Read Avatars" ON storage.objects FOR SELECT USING (bucket_id = 'avatars');
DROP POLICY IF EXISTS "Auth Upload Avatars" ON storage.objects;
CREATE POLICY "Auth Upload Avatars" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'avatars' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Group Read Memories" ON storage.objects;
CREATE POLICY "Group Read Memories" ON storage.objects FOR SELECT USING (bucket_id = 'memories' AND auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Auth Upload Memories" ON storage.objects;
CREATE POLICY "Auth Upload Memories" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'memories' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Group Read Chat Media" ON storage.objects;
CREATE POLICY "Group Read Chat Media" ON storage.objects FOR SELECT USING (bucket_id = 'chat-media' AND auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Auth Upload Chat Media" ON storage.objects;
CREATE POLICY "Auth Upload Chat Media" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'chat-media' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Group Read Payment QR" ON storage.objects;
CREATE POLICY "Group Read Payment QR" ON storage.objects FOR SELECT USING (bucket_id = 'payment-qr' AND auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Auth Upload Payment QR" ON storage.objects;
CREATE POLICY "Auth Upload Payment QR" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'payment-qr' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Private Snaps Access" ON storage.objects;
CREATE POLICY "Private Snaps Access" ON storage.objects FOR ALL USING (bucket_id = 'snaps' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Group Read Notes Storage" ON storage.objects;
CREATE POLICY "Group Read Notes Storage" ON storage.objects FOR SELECT USING (bucket_id IN ('notes', 'study-notes', 'friend-os-files') AND auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Auth Upload Notes Storage" ON storage.objects;
CREATE POLICY "Auth Upload Notes Storage" ON storage.objects FOR INSERT WITH CHECK (bucket_id IN ('notes', 'study-notes', 'friend-os-files') AND auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Auth Delete Notes Storage" ON storage.objects;
CREATE POLICY "Auth Delete Notes Storage" ON storage.objects FOR DELETE USING (bucket_id IN ('notes', 'study-notes', 'friend-os-files') AND auth.role() = 'authenticated');
`;
