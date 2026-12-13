self.onmessage = async ({ data: { method, args } }) => {
  try {
    const value = await self.sourcePlugin[method](...args);
    self.postMessage({ value: JSON.stringify(value) });
  } catch (e) {
    self.postMessage({ error: String(e.message || e) });
  }
};
