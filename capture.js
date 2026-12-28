// Hands raw microphone samples to the page, with the exact time each block was heard.
registerProcessor('capture', class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage({ t: currentTime, x: input[0].slice() });
    return true;
  }
});
