'use strict';

/** Read explicit flags from normalized models or provider catalog entries. */
function catalogCapabilities(model) {
  const parameters = Array.isArray(model?.supported_parameters) ? model.supported_parameters : [];
  return {
    tools: model?.capabilities?.tools === true || model?.functionCalling === true || parameters.includes('tools'),
    reasoning: model?.capabilities?.reasoning === true || model?.reasoning === true ||
      parameters.includes('reasoning') || parameters.includes('reasoning_effort'),
  };
}

/** Attach capabilities from the catalog that supplied each picker row. */
function withModelCapabilities(entries, catalogs) {
  const byKey = new Map();
  for (const [provider, models] of Object.entries(catalogs || {})) {
    for (const model of models || []) {
      if (model?.id) byKey.set(`${provider}||${model.id}`, model);
    }
  }
  return (entries || []).map((entry) => {
    const model = byKey.get(`${entry.provider}||${entry.id}`);
    if (!model) return entry;
    const capabilities = catalogCapabilities(model);
    return {
      ...entry,
      ...(model.vision === true ? { vision: true } : {}),
      ...(capabilities.tools || capabilities.reasoning ? { capabilities } : {}),
    };
  });
}

module.exports = { withModelCapabilities, catalogCapabilities };
