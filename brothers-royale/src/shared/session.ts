import { isSkin } from './lobby/profile';
import { PROTOCOL_VERSION, type JoinOptions } from './protocol';

export const NAME_MAX = 16;
/** Fase 17.1: códigos de sala de 6 dígitos (antes 8 caracteres alfanuméricos). */
export const CODE_MAX = 6;
export const CODE_LENGTH = 6;

/** Limpia el nombre visible: sin caracteres de control, espacios colapsados, longitud acotada. */
export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX);
}

/** Código de sala: solo dígitos (se conservan los ceros iniciales), máx. 6. Vacío = sala pública. */
export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(0, CODE_MAX);
}

/** ¿Código completo de sala privada? (exactamente 6 dígitos). */
export const isRoomCode = (code: string): boolean => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);

export type JoinValidation = { ok: true; options: Required<JoinOptions> } | { ok: false; reason: 'protocol' | 'options' };

/** Valida las opciones de unión que manda el cliente (nunca confiar en ellas). */
export function validateJoinOptions(raw: unknown): JoinValidation {
  if (typeof raw !== 'object' || raw === null) return { ok: false, reason: 'options' };
  const o = raw as Record<string, unknown>;
  if (o.protocol !== PROTOCOL_VERSION) return { ok: false, reason: 'protocol' };
  if (o.skin !== undefined && !isSkin(o.skin)) return { ok: false, reason: 'options' };
  return { ok: true, options: { protocol: PROTOCOL_VERSION, name: sanitizeName(o.name) || 'Jugador', code: sanitizeRoomCode(o.code), skin: isSkin(o.skin) ? o.skin : 0 } };
}

/** Evita nombres repetidos en la sala: "Ana", "Ana 2", "Ana 3"… */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(name)) return name;
  for (let i = 2; i < 1000; i++) {
    const suffix = ` ${i}`;
    const candidate = name.slice(0, NAME_MAX - suffix.length) + suffix;
    if (!set.has(candidate)) return candidate;
  }
  return name;
}
