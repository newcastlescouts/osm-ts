/** A value that can be sent as a query-string or form field. `null` and `undefined` are omitted. */
export type FormValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly FormValue[]
  | { readonly [key: string]: FormValue };

export type FormFields = Record<string, FormValue>;

/**
 * Encode fields the way PHP reads them: arrays become `key[0]=a&key[1]=b`,
 * objects become `key[sub]=v`. OSM requires POST bodies in this
 * `application/x-www-form-urlencoded` form; a JSON body gets the app blocked.
 */
export function encodeForm(fields: FormFields | undefined): URLSearchParams {
  const params = new URLSearchParams();
  if (!fields) return params;
  for (const [key, value] of Object.entries(fields)) append(params, key, value);
  return params;
}

function append(params: URLSearchParams, key: string, value: FormValue): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => append(params, `${key}[${i}]`, v));
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) append(params, `${key}[${k}]`, v);
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`Form field "${key}" is not a finite number`);
    params.append(key, String(value));
  } else {
    params.append(key, String(value));
  }
}
