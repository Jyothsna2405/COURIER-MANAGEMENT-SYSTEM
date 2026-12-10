
import os
import secrets
from datetime import datetime
from functools import wraps

import mysql.connector
from mysql.connector import Error
from flask import Flask, jsonify, render_template, request, session
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
app.secret_key = os.getenv("SECRET_KEY", "replace-this-with-a-long-random-secret")

DB_NAME = "swiftcourier_redesign"
DB_CONFIG = {
    "host": os.getenv("MYSQL_HOST", "localhost"),
    "user": os.getenv("MYSQL_USER", "root"),
    "password": os.getenv("MYSQL_PASSWORD", "jyothsna_2005"),
    "port": int(os.getenv("MYSQL_PORT", "3306")),
}

STATUSES = [
    "Booked",
    "Picked Up",
    "In Transit",
    "Out for Delivery",
    "Delivered",
    "Received",
]


def get_connection(use_database=True):
    config = DB_CONFIG.copy()
    if use_database:
        config["database"] = DB_NAME
    return mysql.connector.connect(**config)


def init_database():
    # Create the database first.
    connection = get_connection(use_database=False)
    cursor = connection.cursor()
    cursor.execute(
        f"CREATE DATABASE IF NOT EXISTS `{DB_NAME}` "
        "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
    )
    cursor.close()
    connection.close()

    connection = get_connection()
    cursor = connection.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(150) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            role ENUM('admin', 'customer') NOT NULL,
            phone VARCHAR(30) DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS orders (
            id INT AUTO_INCREMENT PRIMARY KEY,
            tracking_number VARCHAR(40) NOT NULL UNIQUE,
            customer_id INT NOT NULL,
            recipient_name VARCHAR(100) NOT NULL,
            recipient_phone VARCHAR(30) NOT NULL,
            pickup_address TEXT NOT NULL,
            delivery_address TEXT NOT NULL,
            parcel_description VARCHAR(255) NOT NULL,
            weight DECIMAL(8,2) NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            payment_status ENUM('Unpaid', 'Paid') DEFAULT 'Unpaid',
            delivery_status ENUM(
                'Booked', 'Picked Up', 'In Transit',
                'Out for Delivery', 'Delivered', 'Received'
            ) DEFAULT 'Booked',
            current_location VARCHAR(255) DEFAULT 'Booking confirmed',
            booked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                ON UPDATE CURRENT_TIMESTAMP,
            received_at DATETIME NULL,
            CONSTRAINT fk_order_customer
                FOREIGN KEY (customer_id) REFERENCES users(id)
                ON DELETE RESTRICT
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS payments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT NOT NULL,
            customer_id INT NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            payment_reference VARCHAR(80) NOT NULL UNIQUE,
            payment_status ENUM('Paid') NOT NULL DEFAULT 'Paid',
            paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT fk_payment_order
                FOREIGN KEY (order_id) REFERENCES orders(id)
                ON DELETE CASCADE,
            CONSTRAINT fk_payment_customer
                FOREIGN KEY (customer_id) REFERENCES users(id)
                ON DELETE RESTRICT
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS tracking_events (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT NOT NULL,
            status VARCHAR(40) NOT NULL,
            location VARCHAR(255) NOT NULL,
            note VARCHAR(255) DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT fk_tracking_order
                FOREIGN KEY (order_id) REFERENCES orders(id)
                ON DELETE CASCADE
        )
    """)

    # Create demo accounts if they do not already exist.
    demo_users = [
        (
            "SwiftCourier Administrator",
            "admin@swiftcourier.com",
            generate_password_hash("admin123"),
            "admin",
            ""
        ),
        (
            "Demo Customer",
            "customer@swiftcourier.com",
            generate_password_hash("customer123"),
            "customer",
            "9876543210"
        ),
    ]

    for user in demo_users:
        cursor.execute(
            "INSERT IGNORE INTO users "
            "(name, email, password_hash, role, phone) "
            "VALUES (%s, %s, %s, %s, %s)",
            user
        )

    connection.commit()
    cursor.close()
    connection.close()


def query_db(sql, params=(), fetchone=False, commit=False):
    connection = get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        cursor.execute(sql, params)
        result = cursor.fetchone() if fetchone else cursor.fetchall()
        if commit:
            connection.commit()
        return result
    finally:
        cursor.close()
        connection.close()


def current_user():
    user_id = session.get("user_id")
    if not user_id:
        return None
    return query_db(
        "SELECT id, name, email, role, phone FROM users WHERE id=%s",
        (user_id,),
        fetchone=True
    )


def login_required(role=None):
    def decorator(function):
        @wraps(function)
        def wrapper(*args, **kwargs):
            user = current_user()
            if not user:
                return jsonify({"error": "Please log in again."}), 401
            if role and user["role"] != role:
                return jsonify({"error": "You are not allowed to do that."}), 403
            return function(*args, **kwargs)
        return wrapper
    return decorator


def order_for_user(order_id, user):
    if user["role"] == "admin":
        return query_db(
            "SELECT * FROM orders WHERE id=%s",
            (order_id,),
            fetchone=True
        )
    return query_db(
        "SELECT * FROM orders WHERE id=%s AND customer_id=%s",
        (order_id, user["id"]),
        fetchone=True
    )


def tracking_number():
    return "SWC-" + secrets.token_hex(5).upper()


@app.route("/")
def home():
    return render_template("index.html")


@app.get("/api/me")
def me():
    user = current_user()
    if not user:
        return jsonify({"user": None})
    return jsonify({"user": user})


@app.post("/api/login")
def api_login():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))
    role = str(data.get("role", "")).strip().lower()

    if role not in ("admin", "customer") or not email or not password:
        return jsonify({"error": "Enter your email and password."}), 400

    user = query_db(
        "SELECT * FROM users WHERE email=%s AND role=%s",
        (email, role),
        fetchone=True
    )

    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email, password, or account type."}), 401

    session.clear()
    session["user_id"] = user["id"]
    return jsonify({
        "message": "Login successful.",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
        }
    })


@app.post("/api/logout")
def api_logout():
    session.clear()
    return jsonify({"message": "Logged out."})


@app.get("/api/orders")
@login_required()
def get_orders():
    user = current_user()

    if user["role"] == "admin":
        orders = query_db("""
            SELECT o.*, u.name AS customer_name, u.email AS customer_email
            FROM orders o
            JOIN users u ON u.id=o.customer_id
            ORDER BY o.booked_at DESC
        """)
    else:
        orders = query_db("""
            SELECT o.*, u.name AS customer_name, u.email AS customer_email
            FROM orders o
            JOIN users u ON u.id=o.customer_id
            WHERE o.customer_id=%s
            ORDER BY o.booked_at DESC
        """, (user["id"],))

    return jsonify({"orders": orders})


@app.post("/api/orders")
@login_required("customer")
def create_order():
    user = current_user()
    data = request.get_json(silent=True) or {}

    required = [
        "recipient_name", "recipient_phone", "pickup_address",
        "delivery_address", "parcel_description", "weight"
    ]
    if any(not str(data.get(field, "")).strip() for field in required):
        return jsonify({"error": "Please complete every booking field."}), 400

    try:
        weight = float(data["weight"])
        if weight <= 0 or weight > 1000:
            raise ValueError()
    except (ValueError, TypeError):
        return jsonify({"error": "Weight must be greater than 0 and at most 1000 kg."}), 400

    # Demonstration pricing: base ₹50 plus ₹20 per kg.
    amount = round(50 + weight * 20, 2)
    reference = tracking_number()

    connection = get_connection()
    cursor = connection.cursor()
    try:
        cursor.execute("""
            INSERT INTO orders (
                tracking_number, customer_id, recipient_name,
                recipient_phone, pickup_address, delivery_address,
                parcel_description, weight, amount, current_location
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (
            reference, user["id"],
            str(data["recipient_name"]).strip(),
            str(data["recipient_phone"]).strip(),
            str(data["pickup_address"]).strip(),
            str(data["delivery_address"]).strip(),
            str(data["parcel_description"]).strip(),
            weight, amount, "Pickup pending"
        ))
        order_id = cursor.lastrowid

        cursor.execute("""
            INSERT INTO tracking_events (order_id, status, location, note)
            VALUES (%s, 'Booked', 'Pickup pending', 'Booking created')
        """, (order_id,))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()

    return jsonify({
        "message": "Booking created successfully.",
        "order_id": order_id,
        "tracking_number": reference,
        "amount": amount
    }), 201


@app.post("/api/orders/<int:order_id>/pay")
@login_required("customer")
def pay_order(order_id):
    user = current_user()
    order = order_for_user(order_id, user)

    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order["payment_status"] == "Paid":
        return jsonify({"error": "This order is already paid."}), 400
    if order["delivery_status"] == "Received":
        return jsonify({"error": "This order has already been received."}), 400

    reference = "PAY-" + secrets.token_hex(6).upper()
    connection = get_connection()
    cursor = connection.cursor()
    try:
        cursor.execute("""
            INSERT INTO payments
                (order_id, customer_id, amount, payment_reference)
            VALUES (%s,%s,%s,%s)
        """, (order_id, user["id"], order["amount"], reference))

        cursor.execute("""
            UPDATE orders SET payment_status='Paid' WHERE id=%s
        """, (order_id,))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()

    return jsonify({
        "message": "Demo payment recorded successfully.",
        "payment_reference": reference
    })


@app.get("/api/orders/<int:order_id>/tracking")
@login_required()
def get_tracking(order_id):
    user = current_user()
    order = order_for_user(order_id, user)

    if not order:
        return jsonify({"error": "Order not found."}), 404

    events = query_db("""
        SELECT status, location, note, created_at
        FROM tracking_events
        WHERE order_id=%s
        ORDER BY created_at DESC, id DESC
    """, (order_id,))

    return jsonify({"order": order, "events": events})


@app.post("/api/orders/<int:order_id>/status")
@login_required("admin")
def update_order_status(order_id):
    data = request.get_json(silent=True) or {}
    status = str(data.get("status", "")).strip()
    location = str(data.get("location", "")).strip()
    note = str(data.get("note", "")).strip()

    if status not in STATUSES:
        return jsonify({"error": "Choose a valid delivery status."}), 400
    if not location:
        return jsonify({"error": "Enter the current delivery location."}), 400

    order = query_db(
        "SELECT * FROM orders WHERE id=%s",
        (order_id,),
        fetchone=True
    )
    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order["delivery_status"] == "Received":
        return jsonify({"error": "A received order can no longer be updated."}), 400
    if status == "Received":
        return jsonify({
            "error": "Only the customer can confirm receipt."
        }), 403

    connection = get_connection()
    cursor = connection.cursor()
    try:
        cursor.execute("""
            UPDATE orders
            SET delivery_status=%s, current_location=%s
            WHERE id=%s
        """, (status, location, order_id))

        cursor.execute("""
            INSERT INTO tracking_events (order_id, status, location, note)
            VALUES (%s,%s,%s,%s)
        """, (order_id, status, location, note or "Status updated by admin"))

        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()

    return jsonify({"message": "Delivery status and tracking updated."})


@app.post("/api/orders/<int:order_id>/received")
@login_required("customer")
def confirm_received(order_id):
    user = current_user()
    order = order_for_user(order_id, user)

    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order["delivery_status"] != "Delivered":
        return jsonify({
            "error": "You can confirm receipt only after the order is marked Delivered."
        }), 400

    connection = get_connection()
    cursor = connection.cursor()
    try:
        cursor.execute("""
            UPDATE orders
            SET delivery_status='Received',
                current_location='Received by customer',
                received_at=%s
            WHERE id=%s AND customer_id=%s
        """, (datetime.now(), order_id, user["id"]))

        cursor.execute("""
            INSERT INTO tracking_events (order_id, status, location, note)
            VALUES (%s, 'Received', 'Received by customer',
                    'Customer confirmed receipt')
        """, (order_id,))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()

    return jsonify({"message": "Receipt confirmed successfully."})


@app.delete("/api/orders/<int:order_id>")
@login_required("admin")
def delete_order(order_id):
    order = query_db(
        "SELECT * FROM orders WHERE id=%s",
        (order_id,),
        fetchone=True
    )

    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order["delivery_status"] != "Received":
        return jsonify({
            "error": "Deletion is allowed only after the customer confirms receipt."
        }), 400

    query_db("DELETE FROM orders WHERE id=%s", (order_id,), commit=True)
    return jsonify({"message": "Received order deleted successfully."})


@app.get("/api/payments")
@login_required()
def get_payments():
    user = current_user()

    if user["role"] == "admin":
        payments = query_db("""
            SELECT p.*, o.tracking_number, u.name AS customer_name
            FROM payments p
            JOIN orders o ON o.id=p.order_id
            JOIN users u ON u.id=p.customer_id
            ORDER BY p.paid_at DESC
        """)
    else:
        payments = query_db("""
            SELECT p.*, o.tracking_number, u.name AS customer_name
            FROM payments p
            JOIN orders o ON o.id=p.order_id
            JOIN users u ON u.id=p.customer_id
            WHERE p.customer_id=%s
            ORDER BY p.paid_at DESC
        """, (user["id"],))

    return jsonify({"payments": payments})


@app.errorhandler(Error)
def handle_database_error(error):
    app.logger.exception("Database error")
    return jsonify({
        "error": "A database error occurred. Check MySQL is running and the database credentials are correct."
    }), 500


@app.errorhandler(500)
def handle_server_error(error):
    app.logger.exception("Application error")
    return jsonify({"error": "Unexpected server error. Check the terminal for details."}), 500


if __name__ == "__main__":
    try:
        init_database()
        print("\nSwiftCourier database is ready.")
        print("Admin: admin@swiftcourier.com / admin123")
        print("Customer: customer@swiftcourier.com / customer123")
        app.run(debug=True)
    except Error as error:
        print("\nCould not connect to MySQL.")
        print("Check that MySQL is running and MYSQL_USER / MYSQL_PASSWORD are correct.")
        print("MySQL error:", error)