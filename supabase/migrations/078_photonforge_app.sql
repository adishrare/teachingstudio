/** Migration 078: PhotonForge joins the App Store as a free app (draw a photonics structure, get a Meep or MPB script). */
insert into public.store_apps (code, name, tagline, description, category, route, icon, audience, price_inr, sort) values
  ('photonforge', 'PhotonForge', 'Draw a photonic structure and get a Meep or MPB script', 'Draw blocks, rods and polygons, choose materials, place sources and monitors, set PML, periodic, Bloch or electric-wall boundaries, then download a ready script for the open-source Meep (time-domain) or MPB (photonic band structure) solvers. Your drawing stays on your device.', 'simulator', '/photonforge/', 'flask', 'both', 0, 2)
  on conflict do nothing;
