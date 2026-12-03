# eDEX-UI 2.3.2

Metrics pipeline update.

## Highlights

- **One persistent `nvidia-smi --loop=2` process** shared by the GPU and Thermals widgets. No repeated `nvidia-smi` spawns.
- **Shared `systeminformation` cache** (2s, 5s in performance mode) so multiple widgets reuse one WMI query.
- **Automatic fallback**: if `nvidia-smi` is unavailable, the service uses a one-shot query and then `systeminformation`.
- Measured on the test machine: eDEX-UI CPU sum 4.2% → 3.8% of system; system CPU after launch 39% → 23% (background load varies).

## Install

Download `eDEX-UI-Windows-x64.exe` and run it. The installer is unsigned; Windows SmartScreen may warn.

## SHA256

```
PENDING
```
