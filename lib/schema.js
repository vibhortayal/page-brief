/* The Page Brief schema and a small JSON Schema validator.
   Not Ajv on purpose: Ajv builds validators with new Function(), which Chrome's Manifest V3 extension pages forbid.
   Supported keywords: type, enum, required, properties, additionalProperties (false), items, minItems, maxItems,
   minLength, maxLength, pattern, minimum, maximum. */
(function (root) {
  'use strict';

  var BRIEF_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'key_points', 'tags', 'tone', 'reading_minutes'],
    properties: {
      summary: { type: 'string', minLength: 20, maxLength: 400, description: 'One or two sentences.' },
      key_points: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'string', minLength: 5, maxLength: 200 }, description: 'The main points, one short sentence each.' },
      tags: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', pattern: '^[a-z0-9-]{2,24}$' }, description: 'Lowercase topic tags, hyphens allowed.' },
      tone: { type: 'string', enum: ['neutral', 'positive', 'negative', 'mixed'] },
      reading_minutes: { type: 'integer', minimum: 1, maximum: 60, description: 'Estimated minutes to read the original.' }
    }
  };

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  function isType(v, t) {
    var actual = typeOf(v);
    if (t === 'integer') return actual === 'number' && Number.isInteger(v);
    if (t === 'number') return actual === 'number' && isFinite(v);
    return actual === t;
  }

  /** Returns a list of { path, message }. Empty means valid. */
  function validate(schema, value, path) {
    var at = path || '$';
    var errs = [];
    var add = function (m) { errs.push({ path: at, message: m }); };
    if (schema.type && !isType(value, schema.type)) {
      add('must be ' + (schema.type === 'integer' ? 'an integer' : 'a ' + schema.type) + ' but is ' + typeOf(value));
      return errs;
    }
    if (schema.enum && schema.enum.indexOf(value) < 0) add('must be one of ' + schema.enum.map(function (e) { return JSON.stringify(e); }).join(', ') + ' but is ' + JSON.stringify(value));
    if (typeof value === 'string') {
      if (schema.minLength != null && value.length < schema.minLength) add('is too short (' + value.length + ' characters, at least ' + schema.minLength + ')');
      if (schema.maxLength != null && value.length > schema.maxLength) add('is too long (' + value.length + ' characters, at most ' + schema.maxLength + ')');
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) add('does not match ' + schema.pattern + ' (got ' + JSON.stringify(value) + ')');
    }
    if (typeof value === 'number') {
      if (schema.minimum != null && value < schema.minimum) add('must be at least ' + schema.minimum + ' but is ' + value);
      if (schema.maximum != null && value > schema.maximum) add('must be at most ' + schema.maximum + ' but is ' + value);
    }
    if (Array.isArray(value)) {
      if (schema.minItems != null && value.length < schema.minItems) add('needs at least ' + schema.minItems + ' items but has ' + value.length);
      if (schema.maxItems != null && value.length > schema.maxItems) add('needs at most ' + schema.maxItems + ' items but has ' + value.length);
      if (schema.items) value.forEach(function (item, i) { errs = errs.concat(validate(schema.items, item, at + '[' + i + ']')); });
    }
    if (typeOf(value) === 'object') {
      (schema.required || []).forEach(function (k) { if (!(k in value)) errs.push({ path: at + '.' + k, message: 'is required but missing' }); });
      var props = schema.properties || {};
      Object.keys(value).forEach(function (k) {
        if (props[k]) errs = errs.concat(validate(props[k], value[k], at + '.' + k));
        else if (schema.additionalProperties === false) errs.push({ path: at + '.' + k, message: 'is not allowed (unknown property)' });
      });
    }
    return errs;
  }

  function formatErrors(errs) {
    return errs.map(function (e) { return e.path + ' ' + e.message; });
  }

  /** The subset Gemini's responseSchema understands: no pattern, no additionalProperties, no length limits on strings. */
  function toGeminiSchema(schema) {
    var out = {};
    ['description', 'enum', 'required', 'minItems', 'maxItems', 'minimum', 'maximum'].forEach(function (k) { if (schema[k] != null) out[k] = schema[k]; });
    if (schema.type) out.type = schema.type.toUpperCase();
    if (schema.properties) {
      out.properties = {};
      Object.keys(schema.properties).forEach(function (k) { out.properties[k] = toGeminiSchema(schema.properties[k]); });
    }
    if (schema.items) out.items = toGeminiSchema(schema.items);
    return out;
  }

  var api = { BRIEF_SCHEMA: BRIEF_SCHEMA, validate: validate, formatErrors: formatErrors, toGeminiSchema: toGeminiSchema };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PageBriefSchema = api;
})(typeof self !== 'undefined' ? self : this);
