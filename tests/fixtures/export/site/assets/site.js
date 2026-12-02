// Fictional fixture site — 360Web Lead Engine.
// Progressive enhancement only: the export loads nothing from outside itself,
// makes no network calls, and needs no build step. Without this file the site
// still renders and every link still works.
(function () {
  'use strict';

  document.documentElement.classList.add('js');

  var toggle = document.getElementById('nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.hidden = false;
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  var year = document.querySelector('[data-year]');
  if (year) year.textContent = String(new Date().getFullYear());
}());
