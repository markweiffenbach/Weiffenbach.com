// Knopf „Drucken“ auf den Hafenseiten (kein Inline-Skript, damit die Content-Security-Policy streng bleiben kann)
document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => window.print()));
