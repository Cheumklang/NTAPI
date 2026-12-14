'use strict';

/** Read explicit flags from normalized models or provider catalog entries. */
function catalogCapabilities(model) {
  const parameters = Array.isArray(model?.supported_parameters) ? model.supported_parameters : [];
  // Each provider spells "can call tools" its own way. `false` only when one of
  // them says so: a model nobody described must not be hidden as unable.
  const stated = [
    model?.capabilities?.tools,
    model?.capabilities?.function_calling,
    model?.functionCalling,
    model?.supports_tools,
    model?.tool_call,
  ];
  let tools;
  if (stated.includes(true) || parameters.includes('tools')) tools = true;
  else if (stated.includes(false) || parameters.length) tools = false;
  return {
    tools,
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
      ...(capabilities.tools !== undefined || capabilities.reasoning ? { capabilities } : {}),
    };
  });
}

module.exports = { withModelCapabilities, catalogCapabilities };
