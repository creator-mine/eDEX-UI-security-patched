# eDEX-UI 2.3.2

Metrics pipeline update.

## Highlights

- **One persistent `nvidia-smi --loop=2` process** shared by the GPU and Thermals widgets. No repeated `nvidia-smi` spawns.
- **Shared `systeminformation` cache** (2s, 5s in performance mode) so multiple widgets reuse one WMI query.
- **Automatic fallback**: if `nvidia-smi` is unavailable, the service uses a one-shot query and then `systeminformation`.
- Measured on the test machine: eDEX-UI CPU sum ~4.2% → ~2.9% of system; one `nvidia-smi` process instead of repeated spawns.

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
879F77195CDADA8899E970CD631E86977F5010DFDFFB057501CF582654C74241  eDEX-UI-Windows-x64.exe
```
