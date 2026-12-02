import { describe, expect, it } from "vitest";
import { agentEnv } from "../src/worker/agent.js";
import { agentModelId, checkProviderCredentials, modelId, provider, tierFor } from "../src/models.js";

const base = {
  PATH: "/usr/bin",
  AWS_PROFILE: "dev",
  AWS_ACCESS_KEY_ID: "build",
  AWS_SECRET_ACCESS_KEY: "build-secret",
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/creds",
  FACTORY_GITHUB_SECRET_ID: "x",
  GIT_CONFIG_VALUE_0: "AUTHORIZATION: basic abc",
  FACTORY_BEDROCK_REGION: "eu-north-1",
  FACTORY_PROVIDER: "bedrock",
};

describe("agentEnv", () => {
  it("in CodeBuild, replaces every build-role credential with the agent role", () => {
    const env = agentEnv(base, { accessKeyId: "agent", secretAccessKey: "agent-secret", sessionToken: "t" });
    expect(env).toMatchObject({ AWS_ACCESS_KEY_ID: "agent", AWS_SECRET_ACCESS_KEY: "agent-secret", AWS_SESSION_TOKEN: "t", CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "eu-north-1", PATH: "/usr/bin" });
    for (const k of ["AWS_PROFILE", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "FACTORY_GITHUB_SECRET_ID", "GIT_CONFIG_VALUE_0"]) expect(env[k]).toBeUndefined();
  });

  it("locally, keeps the developer's AWS credentials but still strips GitHub and container creds", () => {
    const env = agentEnv(base);
    expect(env).toMatchObject({ AWS_PROFILE: "dev", AWS_ACCESS_KEY_ID: "build" });
    for (const k of ["AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "FACTORY_GITHUB_SECRET_ID", "GIT_CONFIG_VALUE_0"]) expect(env[k]).toBeUndefined();
  });
});

describe("agentEnv on the Claude API", () => {
  it("does not route the agent to Bedrock and passes the API key through", () => {
    const env = agentEnv({ PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-test", CLAUDE_CODE_USE_BEDROCK: "1", FACTORY_GITHUB_SECRET_ID: "x" });
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBe("sk-test");
    expect(env.FACTORY_GITHUB_SECRET_ID).toBeUndefined();
  });
});

describe("models", () => {
  const bedrock = { FACTORY_PROVIDER: "bedrock" };

  it("defaults to the Claude API with first-party model IDs", () => {
    expect(provider({})).toBe("anthropic");
    expect(agentModelId("sonnet", {})).toBe("claude-sonnet-5-5");
    expect(modelId("opus", {})).toBe("claude-opus-5-5");
  });

  it("on Bedrock, uses EU inference profiles for the agent and regional IDs for Mantle", () => {
    expect(agentModelId("sonnet", bedrock)).toBe("eu.anthropic.claude-sonnet-5-5");
    expect(modelId("opus", bedrock)).toBe("anthropic.claude-opus-5-5");
    expect(agentModelId("haiku", { ...bedrock, FACTORY_AGENT_MODEL_HAIKU: "arn:x" })).toBe("arn:x");
  });

  it("rejects an unknown provider and fails fast without an API key", () => {
    expect(() => provider({ FACTORY_PROVIDER: "openai" })).toThrow();
    expect(() => checkProviderCredentials({})).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => checkProviderCredentials({ ANTHROPIC_API_KEY: "k" })).not.toThrow();
    expect(() => checkProviderCredentials(bedrock)).not.toThrow();
  });

  it("maps roles to tiers with overrides and the opus escape hatch", () => {
    expect(tierFor("reviewer", undefined, {})).toBe("opus");
    expect(tierFor("ops-docs", undefined, {})).toBe("haiku");
    expect(tierFor("qa", "opus", {})).toBe("opus");
    expect(tierFor("reviewer", undefined, { FACTORY_OPUS_UNAVAILABLE: "1" })).toBe("sonnet");
  });
});
