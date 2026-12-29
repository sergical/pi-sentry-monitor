import assert from "node:assert/strict";
import { mock, test } from "node:test";

const requests = [];
mock.module("@sentry/node", {
  namedExports: {
    init() {},
    startInactiveSpan({ op }) {
      const usage = {};
      return {
        setAttribute(key, value) {
          if (key.startsWith("gen_ai.usage.")) usage[key] = value;
        },
        updateName() {},
        end() {
          if (op === "gen_ai.request") requests.push(usage);
        },
      };
    },
  },
});
mock.module("../dist/config.js", {
  namedExports: {
    loadPluginConfig: () => ({ config: { includeMessageUsageSpans: true } }),
  },
});

const { default: monitor } = await import("../dist/index.js");
const handlers = new Map();
await monitor({ on: (name, handler) => handlers.set(name, handler) });

function requestUsage(usage, start = true) {
  const timestamp = requests.length + 1;
  const message = { role: "assistant", model: "test", provider: "test", timestamp, usage };
  if (start) handlers.get("message_start")({ message });
  handlers.get("message_end")({ message });
  assert.equal(requests.length, timestamp);
  return requests.at(-1);
}

test("cached input can exceed fresh input without making billable input negative", () => {
  const usage = requestUsage({ input: 1812, cacheRead: 206336, cacheWrite: 0, output: 1681, totalTokens: 3493 });
  assert.deepEqual(usage, {
    "gen_ai.usage.input_tokens": 208148,
    "gen_ai.usage.cache_read.input_tokens": 206336,
    "gen_ai.usage.cache_creation.input_tokens": 0,
    "gen_ai.usage.output_tokens": 1681,
    "gen_ai.usage.total_tokens": 209829,
  });
});

test("count reads and writes once when only message_end arrives", () => {
  const usage = requestUsage({ input: 0, cacheRead: 13, cacheWrite: 7, output: 2, totalTokens: 22 }, false);
  assert.equal(usage["gen_ai.usage.input_tokens"], 20);
  assert.equal(usage["gen_ai.usage.cache_creation.input_tokens"], 7);
  assert.equal(usage["gen_ai.usage.total_tokens"], 22);
});

test("missing cache counters leave ordinary input and output intact", () => {
  assert.deepEqual(requestUsage({ input: 9, output: 0, totalTokens: 9 }), {
    "gen_ai.usage.input_tokens": 9,
    "gen_ai.usage.output_tokens": 0,
    "gen_ai.usage.total_tokens": 9,
  });
});

test("keep a reported total when input or output is unavailable", () => {
  assert.deepEqual(requestUsage({ input: 2, totalTokens: 8 }), {
    "gen_ai.usage.input_tokens": 2,
    "gen_ai.usage.total_tokens": 8,
  });
});
