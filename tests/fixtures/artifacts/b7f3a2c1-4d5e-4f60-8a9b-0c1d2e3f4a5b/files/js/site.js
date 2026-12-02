// Progressive enhancement only: no external dependencies, no network calls.
(function () {
  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
