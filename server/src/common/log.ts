// One JSON line per event on stdout. Lambda and Fargate send stdout to CloudWatch Logs (free within 5 GB a month; set a short
// retention). No custom metrics or alarms on purpose: those cost money per metric and alarm. Search the logs for `"event":"…"`.
export const logEvent = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ event, at: new Date().toISOString(), ...fields }));
