-- The Nonpartisan portal theme moves from blue to civic teal, the colour nonpartisan campaign
-- sites already use (packages/site-components/src/theme/parties.ts). A strong blue reads as
-- Democratic to the independent and nonpartisan candidates this tenant serves.
--
-- The master tenant seed copied the party colours into the organization's own branding, which
-- wins over the code default, so the stored copy is changed too. Only branding that still holds
-- every old seeded colour is changed: a colour an admin chose is kept. Logos and any other keys
-- stay as they are.
--
-- Running it again changes nothing.
SET lock_timeout = '5s';

UPDATE "organizations"
SET "branding" = "branding" || '{"primaryColor": "#0f6e69", "secondaryColor": "#14b8a6", "accentColor": "#99f6e4", "sidebarFrom": "#042f2e", "sidebarTo": "#134e4a"}'::jsonb,
    "updatedAt" = NOW()
WHERE "partyAffiliation" = 'NONPARTISAN'
  AND jsonb_typeof("branding"::jsonb) = 'object'
  AND "branding"->>'primaryColor' = '#1e40af'
  AND "branding"->>'secondaryColor' = '#3b82f6'
  AND "branding"->>'accentColor' = '#bfdbfe'
  AND "branding"->>'sidebarFrom' = '#0f172a'
  AND "branding"->>'sidebarTo' = '#1e3a8a';
