# Foreground model

The game runs the portable U²-Net network in a browser worker on GitHub Pages or in a CPU worker when hosted with Node. The model contains no exhibition photos. No visitor data is sent to a model provider.

- [U²-Net by Qin, Zhang, Huang, Dehghan, Zaiane and Jagersand](https://github.com/xuebinqin/U-2-Net) · [Apache License 2.0](LICENSE)
- [U²-Net paper](https://arxiv.org/abs/2005.09007)
- [Unmodified ONNX export from rembg](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx)
- SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`

[ONNX Runtime](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) and [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html) run CPU inference. The network estimates foreground pixels. Separate checks decide whether an object has a sufficiently clear and measurable outline.
