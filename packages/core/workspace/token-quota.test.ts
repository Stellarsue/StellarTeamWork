// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  MAX_ACCOUNT_TOKEN_LIMIT,
  parseTokenLimitInput,
  remainingAccountTokens,
} from "./token-quota";

describe("parseTokenLimitInput", () => {
  it("treats an empty field as no limit", () => {
    expect(parseTokenLimitInput("")).toEqual({ valid: true, value: null });
    expect(parseTokenLimitInput("   ")).toEqual({ valid: true, value: null });
  });

  it("accepts grouped whole numbers", () => {
    expect(parseTokenLimitInput("1,000")).toEqual({ valid: true, value: 1000 });
    expect(parseTokenLimitInput("12 000")).toEqual({ valid: true, value: 12000 });
    expect(parseTokenLimitInput(String(MAX_ACCOUNT_TOKEN_LIMIT))).toEqual({
      valid: true,
      value: MAX_ACCOUNT_TOKEN_LIMIT,
    });
  });

  it("rejects fractions, negative values, and unsafe integers", () => {
    expect(parseTokenLimitInput("1.5")).toEqual({ valid: false });
    expect(parseTokenLimitInput("-1")).toEqual({ valid: false });
    expect(parseTokenLimitInput("abc")).toEqual({ valid: false });
    expect(parseTokenLimitInput("9007199254740992")).toEqual({ valid: false });
  });
});

describe("remainingAccountTokens", () => {
  it("returns null for an uncapped account", () => {
    expect(remainingAccountTokens(null, 400)).toBeNull();
    expect(remainingAccountTokens(undefined, 400)).toBeNull();
  });

  it("reports remaining tokens and clamps an overshot quota to zero", () => {
    expect(remainingAccountTokens(1000, 400)).toBe(600);
    expect(remainingAccountTokens(1000, 1000)).toBe(0);
    expect(remainingAccountTokens(1000, 1400)).toBe(0);
  });
});
