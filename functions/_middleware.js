// Click Dottore - Cloudflare Pages Function
// Il sito è pubblicato direttamente dalla cartella del repository: questa funzione impedisce di scaricare
// i file tecnici (SQL del database, codice della funzione server, configurazioni, strumenti di sviluppo).
// Viene eseguita SOLO per gli indirizzi elencati in _routes.json: le pagine del sito non passano da qui.
export async function onRequest(context) {
    let corpo = 'Pagina non trovata';
    let tipo = 'text/plain; charset=utf-8';
    try {
        const pagina = await context.env.ASSETS.fetch(new URL('/404', context.request.url));
        if (pagina.ok) { corpo = await pagina.text(); tipo = 'text/html; charset=utf-8'; }
    } catch (_) { /* resta il testo semplice */ }
    return new Response(corpo, {
        status: 404,
        headers: { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
}
