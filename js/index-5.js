// Click Dottore - script della pagina index.html (parte 5 di 6)
// chi ha già effettuato l'accesso vede "La mia area" al posto di Accedi / Registrati
import { supabase } from '../app.js?v=11';
const { data } = await supabase.auth.getSession();
document.documentElement.classList.toggle('con-accesso', !!data.session);
document.querySelectorAll('[data-ospite]').forEach((el) => { el.hidden = !!data.session; });
document.querySelectorAll('[data-utente]').forEach((el) => { el.hidden = !data.session; });

