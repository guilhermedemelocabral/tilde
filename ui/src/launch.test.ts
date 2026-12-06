import { describe, expect, test } from "vitest";
import { takeLaunchToken } from "./launch";

describe("takeLaunchToken", () => {
  test("takes the token and leaves no fragment", () => {
    expect(takeLaunchToken("#t=abc")).toEqual({ token: "abc", rest: "" });
  });

  test("keeps a fragment without t as it is", () => {
    expect(takeLaunchToken("#x=1")).toEqual({ token: null, rest: "#x=1" });
  });

  test("empty hash has no token", () => {
    expect(takeLaunchToken("")).toEqual({ token: null, rest: "" });
  });

  test("keeps the other parameters after taking t", () => {
    expect(takeLaunchToken("#t=abc&x=1")).toEqual({ token: "abc", rest: "#x=1" });
    expect(takeLaunchToken("#x=1&t=abc")).toEqual({ token: "abc", rest: "#x=1" });
  });

  test("empty t= is not a token", () => {
    expect(takeLaunchToken("#t=")).toEqual({ token: null, rest: "#t=" });
  });

  test("hash without leading # still works", () => {
    expect(takeLaunchToken("t=abc")).toEqual({ token: "abc", rest: "" });
  });
});
