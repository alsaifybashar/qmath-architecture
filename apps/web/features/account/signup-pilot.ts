export function signupPilotEnabled(): boolean {
  return process.env['FORMLA_SIGNUP_PILOT'] === '1';
}
