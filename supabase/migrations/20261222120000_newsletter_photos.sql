-- Small copies of store photos for the weekly newsletter (apps/server/src/agents/newsletterPhotos.ts).
-- Public, because sent emails link to them and every inbox must be able to load them, for good.
-- Only the server's service_role key can add files: with no policies on storage.objects for this
-- bucket, nobody else can upload, change or list them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('newsletter-photos', 'newsletter-photos', true, 1048576, array['image/jpeg'])
on conflict (id) do nothing;
