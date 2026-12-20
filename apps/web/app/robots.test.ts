import { expect, it } from "vitest";
import robots from "./robots";

it("does not advertise private app routes to crawlers", () => {
  expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
});
