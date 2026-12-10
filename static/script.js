
"use strict";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

let currentUser = null;
let allOrders = [];
let allPayments = [];
let toastTimer = null;

const STATUSES = [
    "Booked",
    "Picked Up",
    "In Transit",
    "Out for Delivery",
    "Delivered",
    "Received"
];

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function money(value) {
    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 2
    }).format(Number(value || 0));
}

function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short"
    });
}

function statusClass(status) {
    return "status-" + String(status || "booked")
        .toLowerCase().replaceAll(" ", "-");
}

function statusBadge(status) {
    return `<span class="status-badge ${statusClass(status)}">${escapeHtml(status)}</span>`;
}

function paymentBadge(status) {
    const cls = status === "Paid" ? "payment-paid" : "payment-unpaid";
    return `<span class="payment-badge ${cls}">${escapeHtml(status || "Unpaid")}</span>`;
}

function toast(message, isError = false) {
    const element = $("#toast");
    element.textContent = message;
    element.className = "toast show" + (isError ? " error" : "");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        element.className = "toast";
    }, 3500);
}

async function api(url, options = {}) {
    const config = {
        credentials: "same-origin",
        ...options,
        headers: {
            ...(options.body ? { "Content-Type": "application/json" } : {}),
            ...(options.headers || {})
        }
    };

    let response;
    try {
        response = await fetch(url, config);
    } catch (error) {
        throw new Error("Cannot connect to the server. Check that Flask is running.");
    }

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
        if (response.status === 401 && !url.endsWith("/api/login")) {
            showLogin();
        }
        throw new Error(result.error || "Something went wrong.");
    }

    return result;
}

function showLogin() {
    currentUser = null;
    $("#appScreen").classList.add("hidden");
    $("#loginScreen").classList.remove("hidden");
    $("#password").value = "";
}

function showApp(user) {
    currentUser = user;
    $("#loginScreen").classList.add("hidden");
    $("#appScreen").classList.remove("hidden");

    $("#userName").textContent = user.name;
    $("#userRole").textContent = user.role === "admin" ? "Administrator" : "Customer";
    $("#userAvatar").textContent = (user.name || "U").trim().charAt(0).toUpperCase();

    const isAdmin = user.role === "admin";
    $("#welcomeLabel").textContent = isAdmin ? "ADMINISTRATOR WORKSPACE" : "YOUR DELIVERY SPACE";
    $("#welcomeTitle").textContent = isAdmin ? "Welcome to operations." : "Your deliveries, made simple.";
    $("#welcomeText").textContent = isAdmin
        ? "Monitor bookings, payments and delivery progress."
        : "Book a courier, follow its journey and manage your payments.";

    $("#customerQuickActions").classList.toggle("hidden", isAdmin);
    $("#ordersBookingBtn").classList.toggle("hidden", isAdmin);
    $("#newBookingBtn").classList.toggle("hidden", isAdmin);

    $("#ordersHeading").textContent = isAdmin ? "All customer orders" : "Your orders";
    $("#ordersDescription").textContent = isAdmin
        ? "Manage bookings, payments and delivery progress."
        : "View and track your courier bookings.";

    switchView("dashboard");
    loadData();
}

function switchView(view) {
    const names = {
        dashboard: "Overview",
        orders: "Orders",
        payments: "Payments"
    };

    if (!names[view]) return;

    $$(".view").forEach(section => section.classList.add("hidden"));
    $("#" + view + "View").classList.remove("hidden");

    $$(".nav-item").forEach(button => {
        button.classList.toggle("active", button.dataset.view === view);
    });

    $("#pageTitle").textContent = names[view];
    $("#breadcrumbPage").textContent = names[view];

    if (view === "orders") renderOrders();
    if (view === "payments") renderPayments();
}

async function loadData(showMessage = false) {
    if (!currentUser) return;

    try {
        const [ordersResponse, paymentsResponse] = await Promise.all([
            api("/api/orders"),
            api("/api/payments")
        ]);

        allOrders = ordersResponse.orders || [];
        allPayments = paymentsResponse.payments || [];

        renderStats();
        renderRecentOrders();
        renderOrders();
        renderPayments();

        $("#navOrderCount").textContent = allOrders.length;

        if (showMessage) toast("Dashboard updated.");
    } catch (error) {
        if (showMessage) toast(error.message, true);
    }
}

function renderStats() {
    const orders = allOrders;
    const isAdmin = currentUser?.role === "admin";

    $("#statOneLabel").textContent = isAdmin ? "Total orders" : "Your orders";
    $("#statTwoLabel").textContent = "In progress";
    $("#statThreeLabel").textContent = "Received";
    $("#statFourLabel").textContent = "Paid orders";

    $("#statOne").textContent = orders.length;
    $("#statTwo").textContent = orders.filter(o =>
        o.delivery_status !== "Received"
    ).length;
    $("#statThree").textContent = orders.filter(o =>
        o.delivery_status === "Received"
    ).length;
    $("#statFour").textContent = orders.filter(o =>
        o.payment_status === "Paid"
    ).length;
}

function emptyState(title, text) {
    return `<div class="empty-state"><strong>${escapeHtml(title)}</strong>${escapeHtml(text)}</div>`;
}

function renderRecentOrders() {
    const recent = allOrders.slice(0, 5);
    const target = $("#recentOrders");

    if (!recent.length) {
        target.innerHTML = emptyState(
            "No orders yet",
            currentUser?.role === "customer"
                ? "Book your first courier to see it here."
                : "New customer bookings will appear here."
        );
        return;
    }

    target.innerHTML = `
        <table>
            <thead><tr>
                <th>Tracking ID</th><th>Recipient</th><th>Delivery status</th><th>Payment</th><th>Action</th>
            </tr></thead>
            <tbody>
                ${recent.map(order => `
                    <tr>
                        <td><strong>${escapeHtml(order.tracking_number)}</strong>
                            <small>${escapeHtml(formatDate(order.booked_at))}</small></td>
                        <td><strong>${escapeHtml(order.recipient_name)}</strong>
                            <small>${escapeHtml(order.customer_name || "")}</small></td>
                        <td>${statusBadge(order.delivery_status)}</td>
                        <td>${paymentBadge(order.payment_status)}</td>
                        <td><button class="btn-mini" data-track-id="${order.id}">Track</button></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>`;
}

function renderOrders() {
    const target = $("#ordersTable");
    if (!target) return;

    const search = ($("#orderSearch")?.value || "").trim().toLowerCase();
    const orders = allOrders.filter(order => {
        const combined = [
            order.tracking_number,
            order.recipient_name,
            order.recipient_phone,
            order.pickup_address,
            order.delivery_address,
            order.customer_name
        ].join(" ").toLowerCase();

        return combined.includes(search);
    });

    if (!orders.length) {
        target.innerHTML = emptyState(
            "No matching orders",
            search ? "Try a different search term." : "Bookings will appear here."
        );
        return;
    }

    const isAdmin = currentUser?.role === "admin";

    target.innerHTML = `
        <table>
            <thead><tr>
                <th>Shipment</th>
                ${isAdmin ? "<th>Customer</th>" : ""}
                <th>Recipient</th>
                <th>Amount</th>
                <th>Payment</th>
                <th>Delivery status</th>
                <th>Current location</th>
                <th>Actions</th>
            </tr></thead>
            <tbody>
                ${orders.map(order => `
                    <tr>
                        <td><strong>${escapeHtml(order.tracking_number)}</strong>
                            <small>${escapeHtml(formatDate(order.booked_at))}</small></td>
                        ${isAdmin ? `<td><strong>${escapeHtml(order.customer_name)}</strong>
                            <small>${escapeHtml(order.customer_email)}</small></td>` : ""}
                        <td><strong>${escapeHtml(order.recipient_name)}</strong>
                            <small>${escapeHtml(order.recipient_phone)}</small></td>
                        <td><strong>${money(order.amount)}</strong></td>
                        <td>${paymentBadge(order.payment_status)}</td>
                        <td>${statusBadge(order.delivery_status)}</td>
                        <td>${escapeHtml(order.current_location || "—")}</td>
                        <td><div class="action-group">
                            <button class="btn-mini" data-track-id="${order.id}">Track</button>
                            ${!isAdmin && order.payment_status !== "Paid" && order.delivery_status !== "Received"
                                ? `<button class="btn-mini" data-pay-id="${order.id}">Pay</button>` : ""}
                            ${isAdmin && order.delivery_status !== "Received"
                                ? `<button class="btn-mini" data-update-id="${order.id}">Update</button>` : ""}
                            ${!isAdmin && order.delivery_status === "Delivered"
                                ? `<button class="btn-mini" data-received-id="${order.id}">Confirm received</button>` : ""}
                            ${isAdmin && order.delivery_status === "Received"
                                ? `<button class="btn-mini danger" data-delete-id="${order.id}">Delete</button>` : ""}
                        </div></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>`;
}

function renderPayments() {
    const target = $("#paymentsTable");
    if (!target) return;

    if (!allPayments.length) {
        target.innerHTML = emptyState(
            "No payments recorded",
            "Payments will appear here after a customer pays for an order."
        );
        return;
    }

    target.innerHTML = `
        <table>
            <thead><tr>
                <th>Payment reference</th><th>Tracking ID</th>
                ${currentUser?.role === "admin" ? "<th>Customer</th>" : ""}
                <th>Amount</th><th>Status</th><th>Paid on</th>
            </tr></thead>
            <tbody>
                ${allPayments.map(payment => `
                    <tr>
                        <td><strong>${escapeHtml(payment.payment_reference)}</strong></td>
                        <td>${escapeHtml(payment.tracking_number)}</td>
                        ${currentUser?.role === "admin" ? `<td>${escapeHtml(payment.customer_name)}</td>` : ""}
                        <td><strong>${money(payment.amount)}</strong></td>
                        <td>${paymentBadge(payment.payment_status)}</td>
                        <td>${escapeHtml(formatDate(payment.paid_at))}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>`;
}

function openModal(id) {
    $("#" + id).classList.remove("hidden");
}

function closeModal(modal) {
    modal.classList.add("hidden");
}

function openBookingModal() {
    if (currentUser?.role !== "customer") {
        toast("Only customers can book a courier.", true);
        return;
    }
    $("#bookingForm").reset();
    $("#parcelWeight").value = "1";
    updatePricePreview();
    openModal("bookingModal");
}

function updatePricePreview() {
    const weight = Number($("#parcelWeight").value || 0);
    const total = weight > 0 ? 50 + weight * 20 : 0;
    $("#pricePreview").textContent = money(total);
}

async function submitBooking(event) {
    event.preventDefault();

    const submitButton = $("#submitBookingBtn");
    submitButton.disabled = true;

    const payload = {
        recipient_name: $("#recipientName").value.trim(),
        recipient_phone: $("#recipientPhone").value.trim(),
        pickup_address: $("#pickupAddress").value.trim(),
        delivery_address: $("#deliveryAddress").value.trim(),
        parcel_description: $("#parcelDescription").value.trim(),
        weight: Number($("#parcelWeight").value)
    };

    try {
        const result = await api("/api/orders", {
            method: "POST",
            body: JSON.stringify(payload)
        });

        closeModal($("#bookingModal"));
        toast(`Booking created! Tracking ID: ${result.tracking_number}`);
        await loadData();
        switchView("orders");
    } catch (error) {
        toast(error.message, true);
    } finally {
        submitButton.disabled = false;
    }
}

async function payOrder(orderId) {
    const order = allOrders.find(item => Number(item.id) === Number(orderId));
    if (!order) return;

    const accepted = confirm(
        `Record a demo payment of ${money(order.amount)} for ${order.tracking_number}?\n\nThis records a project demonstration payment. No real money will be charged.`
    );
    if (!accepted) return;

    try {
        const result = await api(`/api/orders/${orderId}/pay`, {
            method: "POST",
            body: JSON.stringify({})
        });
        toast(`${result.message} Reference: ${result.payment_reference}`);
        await loadData();
    } catch (error) {
        toast(error.message, true);
    }
}

function openStatusModal(orderId) {
    const order = allOrders.find(item => Number(item.id) === Number(orderId));
    if (!order || currentUser?.role !== "admin") return;

    $("#statusOrderId").value = order.id;
    $("#statusOrderRef").textContent = order.tracking_number;
    $("#deliveryStatus").value = order.delivery_status === "Received"
        ? "Delivered" : order.delivery_status;
    $("#currentLocation").value = order.current_location || "";
    $("#statusNote").value = "";
    openModal("statusModal");
}

async function submitStatus(event) {
    event.preventDefault();

    const orderId = $("#statusOrderId").value;
    const payload = {
        status: $("#deliveryStatus").value,
        location: $("#currentLocation").value.trim(),
        note: $("#statusNote").value.trim()
    };

    try {
        const result = await api(`/api/orders/${orderId}/status`, {
            method: "POST",
            body: JSON.stringify(payload)
        });
        closeModal($("#statusModal"));
        toast(result.message);
        await loadData();
    } catch (error) {
        toast(error.message, true);
    }
}

async function confirmReceived(orderId) {
    const order = allOrders.find(item => Number(item.id) === Number(orderId));
    if (!order) return;

    if (!confirm(`Confirm that you have received ${order.tracking_number}?`)) return;

    try {
        const result = await api(`/api/orders/${orderId}/received`, {
            method: "POST",
            body: JSON.stringify({})
        });
        toast(result.message);
        await loadData();
    } catch (error) {
        toast(error.message, true);
    }
}

async function deleteOrder(orderId) {
    const order = allOrders.find(item => Number(item.id) === Number(orderId));
    if (!order) return;

    if (order.delivery_status !== "Received") {
        toast("An order can be deleted only after the customer confirms receipt.", true);
        return;
    }

    if (!confirm(`Delete received order ${order.tracking_number} permanently?`)) return;

    try {
        const result = await api(`/api/orders/${orderId}`, { method: "DELETE" });
        toast(result.message);
        await loadData();
    } catch (error) {
        toast(error.message, true);
    }
}

async function openTracking(orderId) {
    try {
        const result = await api(`/api/orders/${orderId}/tracking`);
        const order = result.order;
        const events = result.events || [];

        $("#trackingModalRef").textContent = order.tracking_number;
        $("#trackingModalBody").innerHTML = `
            <div class="tracking-summary">
                <div class="tracking-info">
                    <span>Delivery status</span>
                    <strong>${statusBadge(order.delivery_status)}</strong>
                </div>
                <div class="tracking-info">
                    <span>Payment status</span>
                    <strong>${paymentBadge(order.payment_status)}</strong>
                </div>
                <div class="tracking-info">
                    <span>Current location</span>
                    <strong>${escapeHtml(order.current_location || "Not updated")}</strong>
                </div>
                <div class="tracking-info">
                    <span>Recipient</span>
                    <strong>${escapeHtml(order.recipient_name)}</strong>
                </div>
                <div class="tracking-info">
                    <span>Pickup address</span>
                    <strong>${escapeHtml(order.pickup_address)}</strong>
                </div>
                <div class="tracking-info">
                    <span>Delivery address</span>
                    <strong>${escapeHtml(order.delivery_address)}</strong>
                </div>
            </div>
            <h3>Tracking history</h3>
            ${events.length ? `
                <ul class="timeline">
                    ${events.map(event => `
                        <li>
                            <strong>${escapeHtml(event.status)}</strong>
                            <p>${escapeHtml(event.location)}</p>
                            <p>${escapeHtml(event.note || "")}</p>
                            <small>${escapeHtml(formatDate(event.created_at))}</small>
                        </li>
                    `).join("")}
                </ul>
            ` : emptyState("No tracking events", "Updates will appear here.")}
            <p class="inline-note">Tracking updates reflect the latest status and location recorded by the administrator. They are not live GPS coordinates.</p>
        `;
        openModal("trackingModal");
    } catch (error) {
        toast(error.message, true);
    }
}

function trackByNumber(event) {
    event.preventDefault();
    const number = $("#trackingInput").value.trim().toUpperCase();

    if (!number) {
        toast("Enter a tracking number.", true);
        return;
    }

    const order = allOrders.find(item =>
        String(item.tracking_number).toUpperCase() === number
    );

    if (!order) {
        $("#trackingResult").innerHTML = emptyState(
            "Shipment not found",
            "Check the tracking number. Customers can track only their own orders."
        );
        return;
    }

    openTracking(order.id);
}

async function doLogin(event) {
    event.preventDefault();

    const button = $("#loginForm button[type='submit']");
    button.disabled = true;

    try {
        const result = await api("/api/login", {
            method: "POST",
            body: JSON.stringify({
                email: $("#email").value.trim(),
                password: $("#password").value,
                role: $("#loginRole").value
            })
        });

        $("#password").value = "";
        showApp(result.user);
        toast("Welcome to SwiftCourier.");
    } catch (error) {
        toast(error.message, true);
    } finally {
        button.disabled = false;
    }
}

async function doLogout() {
    try {
        await api("/api/logout", { method: "POST" });
    } catch (_) {
        // Return to login even if the session has already expired.
    }

    showLogin();
    toast("You have signed out.");
}

function wireEvents() {
    $("#loginForm").addEventListener("submit", doLogin);
    $("#bookingForm").addEventListener("submit", submitBooking);
    $("#statusForm").addEventListener("submit", submitStatus);
    $("#trackForm").addEventListener("submit", trackByNumber);
    $("#logoutBtn").addEventListener("click", doLogout);

    $$("[data-role]").forEach(button => {
        button.addEventListener("click", () => {
            $("#loginRole").value = button.dataset.role;
            $$(".role-option").forEach(option => {
                option.classList.toggle("selected", option === button);
            });
        });
    });

    document.addEventListener("click", event => {
        const viewButton = event.target.closest("[data-view]");
        if (viewButton) switchView(viewButton.dataset.view);

        if (event.target.closest("#newBookingBtn") ||
            event.target.closest("#ordersBookingBtn")) {
            openBookingModal();
        }

        if (event.target.closest("#refreshBtn") ||
            event.target.closest("#orderRefreshBtn") ||
            event.target.closest("#paymentsRefreshBtn")) {
            loadData(true);
        }

        if (event.target.closest("#trackLatestBtn")) {
            const latest = allOrders[0];
            if (latest) openTracking(latest.id);
            else toast("No orders to track yet.", true);
        }

        const trackButton = event.target.closest("[data-track-id]");
        if (trackButton) openTracking(trackButton.dataset.trackId);

        const payButton = event.target.closest("[data-pay-id]");
        if (payButton) payOrder(payButton.dataset.payId);

        const updateButton = event.target.closest("[data-update-id]");
        if (updateButton) openStatusModal(updateButton.dataset.updateId);

        const receivedButton = event.target.closest("[data-received-id]");
        if (receivedButton) confirmReceived(receivedButton.dataset.receivedId);

        const deleteButton = event.target.closest("[data-delete-id]");
        if (deleteButton) deleteOrder(deleteButton.dataset.deleteId);

        const closeButton = event.target.closest("[data-close-modal]");
        if (closeButton) {
            const modal = closeButton.closest(".modal");
            if (modal) closeModal(modal);
        }
    });

    $$(".modal").forEach(modal => {
        modal.addEventListener("click", event => {
            if (event.target === modal) closeModal(modal);
        });
    });

    $("#parcelWeight").addEventListener("input", updatePricePreview);
    $("#orderSearch").addEventListener("input", renderOrders);
}

async function startApp() {
    wireEvents();

    try {
        const result = await api("/api/me");
        if (result.user) {
            showApp(result.user);
        }
    } catch (error) {
        showLogin();
    }

    // Keep both dashboards fresh while the user remains signed in.
    setInterval(() => {
        if (currentUser) loadData();
    }, 5000);
}

document.addEventListener("DOMContentLoaded", startApp);