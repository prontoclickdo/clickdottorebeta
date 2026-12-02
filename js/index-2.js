// Click Dottore - script della pagina index.html (parte 2 di 6)
(function () {
    var h = document.getElementById('intestazione'), spazio = document.getElementById('spazio-intestazione');
    function misura() { if (!document.body.classList.contains('menu-nascosto')) spazio.style.height = h.offsetHeight + 'px'; }
    misura();
    if (window.ResizeObserver) new ResizeObserver(misura).observe(h); else window.addEventListener('resize', misura);
})();

