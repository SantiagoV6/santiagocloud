const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");

if ("IntersectionObserver" in window && !motionPreference.matches) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-in-view");
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.2 });

  document.querySelectorAll("[data-reveal]").forEach(artifact => revealObserver.observe(artifact));
}

const accents = document.createElement("div");
accents.className = "corner-accents";
accents.setAttribute("aria-hidden", "true");
accents.innerHTML = `
  <div class="corner-cloud">
    <span class="cloud-body"></span>
    <span class="cloud-particles"><i></i><i></i><i></i></span>
  </div>
  <div class="corner-server">
    <span class="server-row"><i></i><i></i></span>
    <span class="server-row"><i></i><i></i></span>
    <span class="server-row"><i></i><i></i></span>
  </div>
`;
document.body.append(accents);

let scrollFrame = 0;

function updateAccents() {
  scrollFrame = 0;
  if (motionPreference.matches) return;

  const page = document.scrollingElement;
  const maxScroll = page.scrollHeight - page.clientHeight;
  const progress = maxScroll > 0 ? Math.min(1, Math.max(0, page.scrollTop / maxScroll)) : 0;
  accents.style.setProperty("--server-aura", String(0.45 + 0.55 * progress));

  for (const animation of accents.getAnimations({ subtree: true })) {
    animation.updatePlaybackRate(1 + 1.4 * progress);
  }
}

function requestAccentUpdate() {
  if (!scrollFrame) scrollFrame = window.requestAnimationFrame(updateAccents);
}

window.addEventListener("scroll", requestAccentUpdate, { passive: true });
window.addEventListener("resize", requestAccentUpdate);
motionPreference.addEventListener("change", requestAccentUpdate);
requestAccentUpdate();

// Open archived résumé and certification links at their new home.
function openLinkedDisclosure() {
  const disclosure = document.getElementById(window.location.hash.slice(1));
  if (disclosure instanceof HTMLDetailsElement && disclosure.classList.contains("home-disclosure")) {
    disclosure.open = true;
    disclosure.scrollIntoView({ block: "start" });
  }
}

openLinkedDisclosure();
window.addEventListener("hashchange", openLinkedDisclosure);
