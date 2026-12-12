import { problems } from '@qmath/server';
import type { ValidationIssue } from '@qmath/server';
import type { AdminComponents } from '@qmath/contracts/api';
import { MODULES } from '../../index.js';
import type { ModuleKey } from '../../index.js';
import { asStrictObject } from './flags.js';

export type MaintenanceState = AdminComponents['schemas']['MaintenanceState'];
export type MaintenanceList = AdminComponents['schemas']['MaintenanceList'];

export interface MaintenanceRow {
  module: string;
  enabled: boolean;
  until: Date | string | null;
  message_en: string | null;
  message_sv: string | null;
  version: number;
  updated_at: Date | string;
}

/** What `PUT /v1/maintenance/{module}` stores; an omitted field clears the stored value. */
export interface MaintenanceChange {
  enabled: boolean;
  until: string | null;
  messageEn: string | null;
  messageSv: string | null;
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const MESSAGE_MAX = 500;

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULES as readonly string[]).includes(value);
}

/** The `module` path parameter: one of the 11 modules (admin.yaml ModuleName). */
export function parseModuleName(raw: string | undefined): ModuleKey {
  if (raw === undefined || !isModuleKey(raw)) {
    throw problems.validationFailed([{ path: 'module', message: `Must be one of ${MODULES.join(', ')}` }]);
  }
  return raw;
}

/** `PUT /v1/maintenance/{module}` body (admin.yaml MaintenanceWrite). */
export function parseMaintenanceWrite(body: unknown): MaintenanceChange {
  const issues: ValidationIssue[] = [];
  const object = asStrictObject(body, ['enabled', 'until', 'message_en', 'message_sv'], issues);
  if (typeof object['enabled'] !== 'boolean') issues.push({ path: 'enabled', message: 'Required boolean' });

  let until: string | null = null;
  const rawUntil = object['until'];
  if (rawUntil !== undefined) {
    if (typeof rawUntil === 'string' && RFC3339.test(rawUntil) && !Number.isNaN(Date.parse(rawUntil))) until = new Date(rawUntil).toISOString();
    else issues.push({ path: 'until', message: 'Must be an RFC 3339 timestamp' });
  }
  const message = (name: 'message_en' | 'message_sv'): string | null => {
    const value = object[name];
    if (value === undefined) return null;
    if (typeof value === 'string' && value.length <= MESSAGE_MAX) return value;
    issues.push({ path: name, message: `Must be a string of at most ${MESSAGE_MAX} characters` });
    return null;
  };
  const messageEn = message('message_en');
  const messageSv = message('message_sv');
  if (issues.length > 0) throw problems.validationFailed(issues);
  return { enabled: object['enabled'] as boolean, until, messageEn, messageSv };
}

export function toMaintenanceState(row: MaintenanceRow): MaintenanceState {
  return {
    module: row.module as ModuleKey,
    enabled: row.enabled,
    ...(row.until === null ? {} : { until: new Date(row.until).toISOString() }),
    ...(row.message_en === null ? {} : { message_en: row.message_en }),
    ...(row.message_sv === null ? {} : { message_sv: row.message_sv }),
  };
}

/** One entry per module, in module order: a module with no row is not in maintenance. */
export function toMaintenanceList(rows: readonly MaintenanceRow[]): MaintenanceList {
  const byModule = new Map(rows.map((row) => [row.module, row]));
  return {
    items: MODULES.map((module) => {
      const row = byModule.get(module);
      return row === undefined ? { module, enabled: false } : toMaintenanceState(row);
    }),
  };
}
