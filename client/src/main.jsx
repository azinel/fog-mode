import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/global.css";
import { App } from "./App.jsx";
import { LandingPage } from "./components/landing/LandingPage.jsx";
import { getRouteFromHash } from "./utils/routing.js";

function Root() {
  const [route, setRoute] = useState(() =>
    getRouteFromHash(window.location.hash)
  );

  useEffect(() => {
    function handleHashChange() {
      const nextRoute = getRouteFromHash(window.location.hash);
      setRoute((prevRoute) => {
        if (prevRoute !== nextRoute) {
          window.scrollTo({ top: 0, behavior: "auto" });
        }
        return nextRoute;
      });
    }

    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  return route === "app" ? <App /> : <LandingPage />;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
