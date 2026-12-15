# Security Policy

## Supported Versions

Only the latest major release of Crane3D receives active security updates and patches. Please ensure you are running the most recent version before reporting an issue.

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |
| < 1.0.0 | :x:                |

---

## Reporting a Vulnerability

**Please do NOT report security vulnerabilities through public GitHub Issues, Discussions, or Pull Requests.**

If you discover a potential security vulnerability, please report it privately using one of the following methods:

1. **GitHub Private Vulnerability Reporting (Preferred):** Go to the **Security** tab of this repository and click **"Report a vulnerability"**.
2. **Email:** Send a detailed report to `[security@crane3d.com]`.

### What to Include in Your Report
To help us triage and reproduce the issue promptly, please include:
* **Affected Version & Environment:** Software version, Electron/Node.js runtime info (if applicable), OS version, and CPU architecture (`x64` / `arm64`).
* **Vulnerability Type & Impact:** e.g., Remote Code Execution (RCE), Sandbox Escape, Memory Corruption in native C++ modules, or Arbitrary File Read/Write.
* **Reproduction Steps:** Step-by-step instructions, Proof-of-Concept (PoC) scripts, or minimal malformed project/geometry files that trigger the issue.

We aim to acknowledge receipt of your report within **48 hours** and provide an initial assessment within **5 business days**.

---

## Scope & Threat Model

Because Crane3D is a local desktop application built on Electron and native C++ modules, please review what is considered in-scope versus out-of-scope:

### In-Scope
* **Electron Process & IPC Security:** Context isolation bypasses, renderer-to-main privilege escalation, or unsafe IPC handlers exposing privileged Node.js/OS APIs to untrusted content.
* **Native C++ Addon Memory Safety:** Buffer overflows, use-after-free, integer overflows, or out-of-bounds reads/writes triggered when parsing untrusted files (e.g., imported CAD/3D models, project files, or external assets).
* **Supply Chain & Dependency Vulnerabilities:** Critical vulnerabilities in bundled dependencies that are directly exploitable in the application's runtime context.

### Out-of-Scope
* **Local Physical/OS Compromise:** Attacks requiring pre-existing local admin privileges, arbitrary local file write access, or physical access to an unlocked machine.
* **Self-XSS / DevTools Abuse:** Issues that require the user to manually open Developer Tools and paste arbitrary JavaScript or load unverified local scripts/plugins.
* **Denial of Service (DoS) via Resource Exhaustion:** Application crashes or freezes caused by intentionally feeding massive or deeply nested files that exceed normal system memory/CPU limits (unless accompanied by memory corruption).
* **Upstream Runtime Issues:** Vulnerabilities solely within Chromium, Electron, or Node.js that have not yet been patched upstream and do not stem from our application code.
