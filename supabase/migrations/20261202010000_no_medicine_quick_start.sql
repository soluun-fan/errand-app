-- Medicine can't be bought through the app (terms), so nothing should suggest it (2026-12-02):
-- retire the seasonal pharmacy quick start and stop "эм"/"pharmacy" from guessing "shopping".
-- The post screen now shows a notice when someone types it (src/lib/restricted-items.ts).
update public.quick_starts
   set active = false, updated_at = now()
 where category = 'shop' and title_en = 'Bring medicine from the pharmacy';

delete from public.category_keywords
 where category = 'shop' and word in ('эм', 'эмийн сан', 'pharmacy');
