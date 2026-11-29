import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { initSmoothWheelScroll } from "../utils/smoothScroll";

const Scroll = () => {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    return initSmoothWheelScroll();
  }, []);

  useEffect(() => {
    if (hash) {
      const targetId = hash.slice(1);
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname, hash]);

  return null;
};

export default Scroll;
