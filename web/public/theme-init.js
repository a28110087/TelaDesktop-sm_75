/* First-paint theme hint. Runs in <head> before the stylesheet so a saved
   light skin never flashes the dark shell. The authoritative value still
   comes from settings.json via /api/bootstrap. */
(function () {
  var theme = "dark";
  try {
    var cached = window.localStorage.getItem("tela-theme");
    if (cached === "light" || cached === "dark") theme = cached;
  } catch (error) {
    /* localStorage unavailable: keep the dark default */
  }
  var root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  var scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.setAttribute("content", theme);
  var color = document.querySelector('meta[name="theme-color"]');
  if (color) color.setAttribute("content", theme === "light" ? "#f3efe6" : "#0b0e14");
})();
