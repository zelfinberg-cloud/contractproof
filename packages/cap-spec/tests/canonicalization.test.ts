import { describe, expect, it } from "vitest";
import { canonicalize, CapError, parseStrictJson, sha256Canonical, sha256Hex } from "../src/index.js";

const expectCode = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CapError);
    expect((e as CapError).code).toBe(code);
    return;
  }
  throw new Error("expected CapError " + code);
};

describe("RFC 8785 canonicalization", () => {
  it("matches the RFC 8785 section 3.2.2 example", () => {
    const input = '{"numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001], "string": "\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/", "literals": [null, true, false]}';
    const expected = '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"\u20ac$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}';
    expect(canonicalize(parseStrictJson(input))).toBe(expected);
  });

  it("sorts keys by UTF-16 code units (RFC 8785 section 3.2.3)", () => {
    const input: Record<string, string> = {};
    for (const k of ["\u20ac", "\r", "\ufb33", "1", "\ud83d\ude00", "\u0080", "\u00f6"]) input[k] = "x";
    const order = ["\r", "1", "\u0080", "\u00f6", "\u20ac", "\ud83d\ude00", "\ufb33"];
    // Object.keys() would reorder integer-like keys, so compare the canonical text directly.
    expect(canonicalize(input)).toBe("{" + order.map((k) => JSON.stringify(k) + ':"x"').join(",") + "}");
  });

  it.each([
    [0, "0"], [-0, "0"], [1, "1"], [-1, "-1"], [1.5, "1.5"], [1e21, "1e+21"], [1e-7, "1e-7"],
    [123456789012345680000, "123456789012345680000"], [0.1 + 0.2, "0.30000000000000004"], [9007199254740991, "9007199254740991"],
    [5e-324, "5e-324"], [1.7976931348623157e308, "1.7976931348623157e+308"]
  ])("serializes number %s as %s", (n, s) => {
    expect(canonicalize(n)).toBe(s);
  });

  it("produces identical bytes for reordered and re-spaced objects", () => {
    const a = parseStrictJson('{"b":1,"a":{"y":[1,2,{"q":true,"p":null}],"x":"s"}}');
    const b = parseStrictJson('{ "a" : { "x" : "s" , "y" : [ 1 , 2 , { "p" : null , "q" : true } ] } , "b" : 1 }');
    expect(canonicalize(a)).toBe(canonicalize(b));
    expect(sha256Canonical(a)).toBe(sha256Canonical(b));
  });

  it("handles empty containers, unicode and control escapes", () => {
    expect(canonicalize({})).toBe("{}");
    expect(canonicalize([])).toBe("[]");
    expect(canonicalize({ e: "\u00e9\ud83d\ude00" })).toBe('{"e":"\u00e9\ud83d\ude00"}');
    expect(canonicalize("\u0001\b\t")).toBe('"\\u0001\\b\\t"');
    expect(canonicalize("\u2028")).toBe('"\u2028"');
  });

  it("does not normalize unicode silently", () => {
    expect(canonicalize("\u00e9")).not.toBe(canonicalize("e\u0301"));
  });

  it("rejects NaN, Infinity and non-JSON values", () => {
    expectCode(() => canonicalize(Number.NaN), "INVALID_NUMBER");
    expectCode(() => canonicalize({ a: Number.POSITIVE_INFINITY }), "INVALID_NUMBER");
    expectCode(() => canonicalize({ a: undefined }), "INVALID_JSON_VALUE");
    expectCode(() => canonicalize(new Date()), "INVALID_JSON_VALUE");
    expectCode(() => canonicalize("\ud800"), "INVALID_UNICODE");
  });

  it("hashes with SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("strict JSON parsing", () => {
  it("rejects duplicate keys", () => expectCode(() => parseStrictJson('{"a":1,"a":2}'), "DUPLICATE_KEY"));
  it("rejects nested duplicate keys", () => expectCode(() => parseStrictJson('{"x":{"a":1,"b":2,"a":3}}'), "DUPLICATE_KEY"));
  it("rejects malformed JSON", () => {
    for (const bad of ["{", '{"a":}', "[1,]", "{'a':1}", "NaN", "Infinity", "01", '{"a":1} x', '"\t"']) {
      expectCode(() => parseStrictJson(bad), "MALFORMED_JSON");
    }
  });
  it("rejects invalid UTF-8", () => expectCode(() => parseStrictJson(new Uint8Array([0x22, 0xc3, 0x28, 0x22])), "INVALID_UTF8"));
  it("rejects excessive nesting", () => expectCode(() => parseStrictJson("[".repeat(40) + "]".repeat(40)), "JSON_TOO_DEEP"));
  it("rejects oversized arrays", () => expectCode(() => parseStrictJson("[" + Array(10_001).fill(0).join(",") + "]"), "JSON_ARRAY_TOO_LARGE"));
  it("rejects oversized input", () => expectCode(() => parseStrictJson('"' + "a".repeat(100) + '"', { maxBytes: 50 }), "JSON_TOO_LARGE"));
  it("rejects integers beyond the safe range", () => expectCode(() => parseStrictJson("12345678901234567890"), "UNSUPPORTED_NUMBER_PRECISION"));
  it("rejects lone surrogate escapes", () => expectCode(() => parseStrictJson('"\\ud800"'), "INVALID_UNICODE"));
  it("guards against prototype pollution keys", () => {
    const v = parseStrictJson('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(v, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("accepts a UTF-8 BOM and standard escapes", () => {
    expect(parseStrictJson("\ufeff" + '{"a":"\\n\\u00e9"}')).toEqual({ a: "\n\u00e9" });
  });
});
