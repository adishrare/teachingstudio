-- Migration 091: the Virtual lab joins the App Store as a free app (interactive experiments for school and college; more are added over time).
insert into public.store_apps (code, name, tagline, description, category, route, icon, audience, price_inr, sort) values
  ('virtual_lab', 'Virtual lab', 'Interactive experiments you can try on screen',
   'Try experiments on screen: change things, watch what happens and see why. It starts with experiments for classes 6 to 8, such as how very small the particles of matter are, and more are added for higher classes and for college. It runs on your own device and nothing you do is saved or sent.',
   'simulator', '/virtual-lab/', 'flask', 'both', 0, 3)
  on conflict do nothing;
