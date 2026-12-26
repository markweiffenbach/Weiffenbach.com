// Tests laufen ohne Internet: jede Netzabfrage schlägt sofort fehl.
globalThis.fetch = async () => { throw new Error('kein Netz im Test'); };
