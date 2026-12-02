import { STSClient, AssumeRoleCommand } from "@aws-sdk/client-sts";

/**
 * Assumes the narrow agent role (Bedrock invoke on the allowed models + sts:AssumeRole on the
 * qmath-dev deploy role, nothing else). Returns undefined when FACTORY_AGENT_ROLE_ARN is unset
 * (run-local uses the developer's own credentials).
 */
export async function agentCredentials(taskId: string) {
  const roleArn = process.env.FACTORY_AGENT_ROLE_ARN;
  if (!roleArn) return undefined;
  const r = await new STSClient({}).send(
    new AssumeRoleCommand({ RoleArn: roleArn, RoleSessionName: `agent-${taskId}`.slice(0, 64), DurationSeconds: 3 * 3600 }),
  );
  const c = r.Credentials;
  if (!c?.AccessKeyId || !c.SecretAccessKey) throw new Error("AssumeRole returned no credentials");
  return { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken };
}
