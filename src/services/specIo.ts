import SwaggerParser from "@apidevtools/swagger-parser";

/**
 * Analyse des entrées / sorties de chaque route d'une spec OpenAPI, pour la carte
 * « Test complet API » : quels champs de la réponse d'une route peuvent alimenter
 * les paramètres d'une autre.
 */

export interface IoOutput {
  path: string;   // ex. "parentFamilies[].parentFamilyCode" ("[]" = élément d'un tableau)
  type: string;   // string | integer | number | boolean
}

export interface IoRoute {
  key: string;        // "METHOD path"
  method: string;
  path: string;
  tag?: string;
  summary?: string;
  outputs: IoOutput[];
}

const MAX_DEPTH = 8;
const MAX_OUTPUTS = 400;
const VALID_METHODS = ["get", "post", "put", "delete", "patch"];

/** Fusionne allOf en un seul schéma objet (propriétés + required). */
function mergeAllOf(schema: any): any {
  if (!schema || !Array.isArray(schema.allOf)) return schema;
  const merged: any = { ...schema, properties: { ...(schema.properties || {}) }, required: [...(schema.required || [])] };
  delete merged.allOf;
  for (const part of schema.allOf) {
    const p = mergeAllOf(part);
    if (!p) continue;
    if (p.type && !merged.type) merged.type = p.type;
    if (p.properties) Object.assign(merged.properties, p.properties);
    if (p.items && !merged.items) merged.items = p.items;
    if (Array.isArray(p.required)) merged.required.push(...p.required);
  }
  return merged;
}

/**
 * Aplatit un schéma de réponse en chemins de champs scalaires.
 * `stack` protège des références circulaires (un schéma n'est suivi que s'il n'est pas
 * déjà dans sa propre chaîne d'ancêtres).
 */
function flatten(schema: any, prefix: string, depth: number, stack: Set<any>, out: Map<string, string>): void {
  if (!schema || typeof schema !== "object" || depth > MAX_DEPTH || out.size >= MAX_OUTPUTS) return;
  if (stack.has(schema)) return;
  stack.add(schema);
  try {
    const s = mergeAllOf(schema);

    for (const key of ["oneOf", "anyOf"]) {
      if (Array.isArray(s[key])) for (const opt of s[key]) flatten(opt, prefix, depth + 1, stack, out);
    }

    if (s.type === "array" || s.items) {
      flatten(s.items, `${prefix}[]`, depth + 1, stack, out);
      return;
    }

    if (s.type === "object" || s.properties) {
      for (const [k, v] of Object.entries<any>(s.properties || {})) {
        flatten(v, prefix ? `${prefix}.${k}` : k, depth + 1, stack, out);
        if (out.size >= MAX_OUTPUTS) return;
      }
      return;
    }

    if (["string", "integer", "number", "boolean"].includes(s.type) && prefix) {
      if (!out.has(prefix)) out.set(prefix, s.type);
    }
  } finally {
    stack.delete(schema);
  }
}

export async function analyzeSpecIo(yamlFilePath: string): Promise<{ routes: IoRoute[] }> {
  const apiSpec: any = await SwaggerParser.dereference(yamlFilePath);
  const paths = apiSpec.paths || {};
  const routes: IoRoute[] = [];

  for (const pathKey of Object.keys(paths)) {
    const pathItem = paths[pathKey];
    for (const methodKey of Object.keys(pathItem)) {
      if (!VALID_METHODS.includes(methodKey.toLowerCase())) continue;
      const op = pathItem[methodKey];
      const method = methodKey.toUpperCase();

      // Réponse de succès : 200, sinon 201, sinon le premier code 2xx.
      const responses = op?.responses || {};
      const okCode = ["200", "201"].find((c) => responses[c]) || Object.keys(responses).find((c) => /^2\d\d$/.test(c));
      const schema = okCode ? responses[okCode]?.content?.["application/json"]?.schema : undefined;

      const out = new Map<string, string>();
      if (schema) flatten(schema, "", 0, new Set(), out);

      routes.push({
        key: `${method} ${pathKey}`,
        method,
        path: pathKey,
        tag: op?.tags?.[0],
        summary: op?.summary,
        outputs: Array.from(out.entries()).map(([path, type]) => ({ path, type })),
      });
    }
  }
  return { routes };
}
