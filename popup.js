function renderAlerts(alerts) {
  const list = document.getElementById("alertsList");
  if (!alerts || alerts.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="icon">🔍</div>
        <p>No signals yet.<br>Checking every 5 minutes<br>during market hours.</p>
      </div>`;
    return;
  }

  list.innerHTML = alerts.map(a => {
    const isBuy = a.signal === "BUY";
    const cls = isBuy ? "buy" : "sell";
    const emoji = isBuy ? "🟢" : "🔴";
    return `
      <div class="alert-card ${cls}">
        <div class="alert-top">
          <span class="alert-signal ${cls}">${emoji} ${a.signal}</span>
          <span class="alert-strategy">${a.strategy}</span>
        </div>
        <div class="alert-reason">${a.reason}</div>
        <div class="alert-price">Price: ₹${a.price} &nbsp;|&nbsp; ${a.time}</div>
      </div>`;
  }).join("");
}

// Load data from storage
chrome.storage.local.get(["alerts", "lastPrice", "lastChecked"], (data) => {
  if (data.lastPrice) {
    document.getElementById("priceValue").textContent = "₹" + data.lastPrice;
  }
  if (data.lastChecked) {
    document.getElementById("lastChecked").textContent = "Last checked: " + data.lastChecked;
  }
  renderAlerts(data.alerts || []);
});

// Refresh button — triggers background check
document.getElementById("refreshBtn").addEventListener("click", () => {
  const btn = document.getElementById("refreshBtn");
  btn.textContent = "Checking...";
  btn.disabled = true;
  chrome.runtime.sendMessage({ action: "runCheck" }, () => {
    setTimeout(() => {
      chrome.storage.local.get(["alerts", "lastPrice", "lastChecked"], (data) => {
        if (data.lastPrice) document.getElementById("priceValue").textContent = "₹" + data.lastPrice;
        if (data.lastChecked) document.getElementById("lastChecked").textContent = "Last checked: " + data.lastChecked;
        renderAlerts(data.alerts || []);
        btn.textContent = "⟳ Check Now";
        btn.disabled = false;
      });
    }, 4000);
  });
});

// Clear alerts
document.getElementById("clearBtn").addEventListener("click", () => {
  chrome.storage.local.set({ alerts: [] }, () => renderAlerts([]));
});
