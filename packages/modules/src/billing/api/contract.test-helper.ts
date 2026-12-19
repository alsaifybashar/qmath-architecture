import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const dir = fileURLToPath(new URL('../../../../contracts/openapi/', import.meta.url));
const load = (file: string): Record<string, unknown> => ({
  ...(parse(readFileSync(dir + file, 'utf8')) as Record<string, unknown>),
  $id: `https://qmath.test/openapi/${file}`,
});

const ajv = new Ajv2020.default({ strict: false, allErrors: true });
(addFormats as unknown as { default: (a: unknown) => void }).default(ajv);
ajv.addSchema(load('shared.yaml'));
ajv.addSchema(load('billing.yaml'));
ajv.addSchema(load('admin.yaml'));

/** Validates `value` against a component schema of `billing.yaml`, `shared.yaml` or `admin.yaml`. */
export function contractErrors(schema: string, value: unknown, file: 'billing' | 'shared' | 'admin' = 'billing'): string[] {
  const validate = ajv.getSchema(`https://qmath.test/openapi/${file}.yaml#/components/schemas/${schema}`);
  if (!validate) throw new Error(`no schema ${schema}`);
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ''}`);
}
