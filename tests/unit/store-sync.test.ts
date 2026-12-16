import { describe, expect, it } from "vitest";
import { parseApp } from "../../supabase/functions/store-sync/index";

const base = { code: "adv_sim", name: "Advanced simulator", tagline: "x", description: "y", category: "simulator", icon: "circuit", audience: "both", price_inr: 199, institute_price_inr: 4999, active: true, sort: 2, route: "/adv-sim/" };

describe("store-sync: parseApp", () => {
  it("accepts a good app and only takes the route when creating", () => {
    const c = parseApp(base, true);
    expect(c.ok && c.app.route).toBe("/adv-sim/");
    const u = parseApp(base, false);
    expect(u.ok && u.app.route).toBeUndefined();
  });
  it("refuses an address outside the app, and bad codes", () => {
    for (const route of ["https://evil.example/", "//evil.example/", "/a//b/", "/UPPER/", "/no-slash", "/" + "a".repeat(70) + "/"]) {
      expect(parseApp({ ...base, route }, true).ok, route).toBe(false);
    }
    expect(parseApp({ ...base, code: "Bad Code" }, true).ok).toBe(false);
    expect(parseApp({ ...base, code: "x" }, true).ok).toBe(false);
  });
  it("checks prices as whole rupees; a free app has no institute price", () => {
    expect(parseApp({ ...base, price_inr: "49" }, true).ok).toBe(true);
    expect(parseApp({ ...base, price_inr: 49.5 }, true).ok).toBe(false);
    expect(parseApp({ ...base, price_inr: -1 }, true).ok).toBe(false);
    expect(parseApp({ ...base, price_inr: 100001 }, true).ok).toBe(false);
    expect(parseApp({ ...base, price_inr: 0 }, true).ok).toBe(false); // institute price still set
    const free = parseApp({ ...base, price_inr: 0, institute_price_inr: "" }, true);
    expect(free.ok && free.app.institute_price_inr).toBeNull();
  });
  it("limits choices to the lists", () => {
    expect(parseApp({ ...base, category: "weapon" }, true).ok).toBe(false);
    expect(parseApp({ ...base, icon: "<script>" }, true).ok).toBe(false);
    expect(parseApp({ ...base, audience: "everyone" }, true).ok).toBe(false);
  });
  it("cleans text and cuts it to length", () => {
    const r = parseApp({ ...base, name: "  Two   spaces\u0001 ", description: "d".repeat(2000) }, true);
    expect(r.ok && r.app.name).toBe("Two spaces");
    expect(r.ok && r.app.description.length).toBe(1200);
  });
});
