// Click Dottore - script della pagina lavora-con-noi.html (parte 1 di 2)
document.querySelector('select[name="specializzazione"]')?.insertAdjacentHTML('beforeend',
    (window.SPECIALIZZAZIONI || []).map((x) => '<option>' + x.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</option>').join(''));

