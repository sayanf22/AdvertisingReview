-- Several cards per account (FEAT-001). Every active card of an account opens that account's page, so
-- card-to-page lookups join profiles.user_id = qr_codes.account_id instead of profiles.qr_id, which now
-- means the account's main card (My QR, attribution of shared-link views and alerts).
--
-- CREATE OR REPLACE keeps each function's owner and grants (0002: REVOKE ALL FROM PUBLIC, GRANT EXECUTE TO
-- dtt_app), so no grant is repeated here. Signatures, SECURITY DEFINER and the pinned search_path are the
-- same as in 0002, so the previous release reads them unchanged.

-- The live page for /p/{slug}. Never returns the draft. Live while the account is approved and at least
-- one of its cards is active; otherwise the row comes back with page_active = false and published = NULL.
CREATE OR REPLACE FUNCTION public_profile_by_slug(p_slug text)
RETURNS TABLE (
  profile_id uuid,
  slug text,
  kind profile_kind,
  published jsonb,
  published_at timestamptz,
  published_version integer,
  page_active boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id,
         p.slug,
         p.kind,
         CASE WHEN a.page_active THEN p.published END,
         p.published_at,
         p.published_version,
         a.page_active
  FROM public.profiles p
  JOIN public.users u ON u.id = p.user_id
  CROSS JOIN LATERAL (
    SELECT (u.status = 'approved' AND EXISTS (
      SELECT 1 FROM public.qr_codes q WHERE q.account_id = p.user_id AND q.status = 'active'
    )) AS page_active
  ) a
  WHERE p.slug = p_slug
    AND p.published IS NOT NULL
$$;
--> statement-breakpoint

-- State of a scanned card for the /setup/{id} screen (plan section 4, step 1). Unknown ids return no row.
-- The business name and slug are returned only for active cards ("Coming soon" screen), from the page of
-- the card's account.
CREATE OR REPLACE FUNCTION public_card_state(p_public_id text)
RETURNS TABLE (
  status qr_status,
  locked_until timestamptz,
  business_name text,
  slug text,
  published boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT q.status,
         q.locked_until,
         CASE WHEN q.status = 'active' THEN u.business_name END,
         CASE WHEN q.status = 'active' THEN p.slug END,
         COALESCE(q.status = 'active' AND p.published IS NOT NULL, false)
  FROM public.qr_codes q
  LEFT JOIN public.users u ON u.id = q.account_id
  LEFT JOIN public.profiles p ON p.user_id = q.account_id
  WHERE q.public_id = p_public_id::bpchar
$$;
--> statement-breakpoint

-- Where /q/{id} and /t/{id} go, and what to count. A row only for an active card of an approved account;
-- every such card of the account goes to the account's page.
CREATE OR REPLACE FUNCTION public_card_destination(p_public_id text)
RETURNS TABLE (
  qr_id uuid,
  user_id uuid,
  profile_id uuid,
  slug text,
  published boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT q.id,
         q.account_id,
         p.id,
         p.slug,
         p.published IS NOT NULL
  FROM public.qr_codes q
  JOIN public.users u ON u.id = q.account_id
  JOIN public.profiles p ON p.user_id = q.account_id
  WHERE q.public_id = p_public_id::bpchar
    AND q.status = 'active'
    AND u.status = 'approved'
$$;
--> statement-breakpoint

-- A page's main card is always one of its own account's cards. At approval the card has no account yet
-- (it is bound when the approval code is entered), so that insert passes. SECURITY DEFINER so the check
-- reads qr_codes whatever the caller's context; search_path pinned, tables schema-qualified.
CREATE FUNCTION profile_card_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  card_account uuid;
  card_public_id text;
BEGIN
  SELECT q.account_id, q.public_id INTO card_account, card_public_id FROM public.qr_codes q WHERE q.id = NEW.qr_id;
  IF card_account IS NOT NULL AND card_account IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'QR % belongs to another account', card_public_id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION profile_card_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER profile_card_guard BEFORE INSERT OR UPDATE OF qr_id, user_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION profile_card_guard();
