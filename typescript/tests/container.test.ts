import "reflect-metadata";
import { describe, it, expect, beforeEach } from "vitest";
import { SimpleContainer, resetGlobalContainer } from "../src/container.js";
import { ErrorCodes } from "../src/errors.js";

describe("SimpleContainer", () => {
  let container: SimpleContainer;

  beforeEach(() => {
    container = new SimpleContainer();
    resetGlobalContainer();
  });

  it("registers and resolves a value", () => {
    const token = Symbol("test");
    container.register(token, () => "hello");
    expect(container.resolve(token)).toBe("hello");
  });

  it("returns singleton on multiple resolves", () => {
    let callCount = 0;
    const token = Symbol("counter");
    container.register(token, () => {
      callCount++;
      return { id: callCount };
    });

    const a = container.resolve(token);
    const b = container.resolve(token);
    expect(a).toBe(b);
    expect(callCount).toBe(1);
  });

  it("throws MCPKIT-CORE-003 for unregistered token", () => {
    const token = Symbol("missing");
    expect(() => container.resolve(token)).toThrow(
      expect.objectContaining({ code: ErrorCodes.DEPENDENCY_NOT_REGISTERED })
    );
  });

  it("has() returns true for registered token", () => {
    const token = Symbol("exists");
    container.register(token, () => 42);
    expect(container.has(token)).toBe(true);
  });

  it("has() returns false for unregistered token", () => {
    const token = Symbol("missing");
    expect(container.has(token)).toBe(false);
  });

  it("child container inherits parent registrations", () => {
    const token = Symbol("parent-token");
    container.register(token, () => "from-parent");
    const child = container.createChild();
    expect(child.resolve(token)).toBe("from-parent");
  });

  it("child container overrides parent registration", () => {
    const token = Symbol("override");
    container.register(token, () => "parent");
    const child = container.createChild() as SimpleContainer;
    child.register(token, () => "child");
    expect(child.resolve(token)).toBe("child");
    expect(container.resolve(token)).toBe("parent");
  });

  it("re-registering clears singleton cache", () => {
    const token = Symbol("re-register");
    container.register(token, () => "first");
    expect(container.resolve(token)).toBe("first");

    container.register(token, () => "second");
    expect(container.resolve(token)).toBe("second");
  });

  it("uses class name in error message for function tokens", () => {
    class MyService {}
    expect(() => container.resolve(MyService)).toThrow("MyService");
  });
});
