document.addEventListener("DOMContentLoaded", () => {

  /* ===== ICONS ===== */
  if (window.lucide) {
    lucide.createIcons();
  }

  /* ===== BAR CHART ===== */
  const barCanvas = document.getElementById("barChart");

  if (barCanvas && window.Chart) {
    new Chart(barCanvas, {
      type: "bar",
      data: {
        labels: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov"],
        datasets: [
          {
            label: "Inpatient",
            data: [30,40,25,50,70,60,80,55,65,75,90],
            backgroundColor: "#22c55e",
            borderRadius: 8,
            barThickness: 10
          },
          {
            label: "Outpatient",
            data: [20,30,15,25,35,30,40,25,35,45,50],
            backgroundColor: "#facc15",
            borderRadius: 8,
            barThickness: 10
          }
        ]
      },
      options: {
        responsive: true,
        animation: {
          duration: 1200,
          easing: "easeOutQuart"
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#111",
            padding: 10,
            cornerRadius: 10
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: "#888" }
          },
          y: {
            grid: { color: "#eee" },
            ticks: { color: "#888" }
          }
        }
      }
    });
  }

  /* ===== DONUT CHART ===== */
  const donutCanvas = document.getElementById("donutChart");

  if (donutCanvas && window.Chart) {
    new Chart(donutCanvas, {
      type: "doughnut",
      data: {
        datasets: [{
          data: [56, 44, 24],
          backgroundColor: ["#22c55e", "#facc15", "#e5e7eb"],
          borderWidth: 0,
          hoverOffset: 12
        }]
      },
      options: {
        cutout: "75%",
        animation: {
          duration: 1200,
          easing: "easeOutQuart"
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#111",
            padding: 10,
            cornerRadius: 10
          }
        }
      }
    });
  }

  /* ===== SMOOTH HOVER (карточки) ===== */
  document.querySelectorAll(".card").forEach(card => {
    card.addEventListener("mouseenter", () => {
      card.style.transform = "translateY(-6px) scale(1.02)";
      card.style.boxShadow = "0 20px 40px rgba(0,0,0,0.08)";
    });

    card.addEventListener("mouseleave", () => {
      card.style.transform = "translateY(0) scale(1)";
      card.style.boxShadow = "0 10px 25px rgba(0,0,0,0.05)";
    });
  });

  /* ===== LIQUID GLASS EFFECT (🔥) ===== */
  document.addEventListener("mousemove", (e) => {
    const x = e.clientX;
    const y = e.clientY;

    document.querySelectorAll(".card").forEach(card => {
      const rect = card.getBoundingClientRect();

      const dx = (x - rect.left) / rect.width;
      const dy = (y - rect.top) / rect.height;

      card.style.background = `
        radial-gradient(
          circle at ${dx * 100}% ${dy * 100}%,
          rgba(255,255,255,0.85),
          rgba(255,255,255,0.55)
        )
      `;
    });
  });

  /* ===== BUTTON GLOW ===== */
  document.querySelectorAll(".btn").forEach(btn => {
    btn.addEventListener("mousemove", (e) => {
      const rect = btn.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      btn.style.background = `
        radial-gradient(circle at ${x}px ${y}px,
        rgba(255,255,255,0.4),
        transparent),
        linear-gradient(135deg, #22c55e, #16a34a)
      `;
    });

    btn.addEventListener("mouseleave", () => {
      btn.style.background = "linear-gradient(135deg, #22c55e, #16a34a)";
    });
  });

  /* ===== ANIMATED NUMBERS ===== */
  function animateNumbers() {
    document.querySelectorAll(".card h3").forEach(el => {
      let value = parseInt(el.innerText.replace(/,/g, ""));

      if (!isNaN(value)) {
        let random = Math.floor(Math.random() * 3);
        el.innerText = (value + random).toLocaleString();
      }
    });
  }

  setInterval(animateNumbers, 6000);

});