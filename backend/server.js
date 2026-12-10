require("dotenv").config();

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const admin = require("firebase-admin");
const fs = require("fs");
const path = require("path");
const { Expo } = require("expo-server-sdk");

const app = express();
const PORT = process.env.PORT || 3000;

/*
  Resend transactional email configuration.
  Keep the API key in Render environment variables.
*/
const STORE_EMAIL =
  process.env.STORE_EMAIL ||
  "stayunknown404@icloud.com";

const EMAIL_FROM =
  process.env.EMAIL_FROM ||
  "STAYUNKNOWN <onboarding@resend.dev>";

async function sendResendEmail({ to, subject, html }) {
  if (!process.env.RESEND_API_KEY) {
    console.warn(
      "RESEND_API_KEY is not configured; email notification skipped."
    );
    return null;
  }

  const response = await fetch(
    "https://api.resend.com/emails",
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type":
          "application/json"
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: Array.isArray(to) ? to : [to],
        subject,
        html
      })
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data?.message ||
      data?.error ||
      "Resend email request failed."
    );
  }

  return data;
}

function escapeEmailHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function buildOrderEmailItems(items) {
  return (Array.isArray(items) ? items : [])
    .map(item => {
      const name = escapeEmailHtml(item.name || item.productId || "Product");
      const quantity = Number(item.quantity || 0);
      const size = escapeEmailHtml(item.size || "-");
      const color = escapeEmailHtml(item.color || "-");
      const lineTotal = Number(item.lineTotal || 0);

      return `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #eee">
            <strong>${name}</strong><br>
            <span style="color:#666;font-size:13px">
              Qty: ${quantity} · Size: ${size} · Colour: ${color}
            </span>
          </td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">
            ₦${lineTotal.toLocaleString("en-NG")}
          </td>
        </tr>`;
    })
    .join("");
}

async function sendOrderConfirmationEmails(order) {
  if (!process.env.RESEND_API_KEY) {
    console.warn(
      "RESEND_API_KEY is not configured; order emails skipped."
    );
    return;
  }

  const customer = order?.customer || {};
  const customerEmail =
    String(customer.email || "").trim().toLowerCase();

  if (!customerEmail) {
    console.warn(
      `No customer email for order ${order?.orderNumber || "unknown"}; customer email skipped.`
    );
  }

  const customerName =
    String(customer.name || "Customer").trim() || "Customer";
  const orderNumber =
    String(order.orderNumber || order.paymentReference || "");
  const paymentReference =
    String(order.paymentReference || orderNumber);
  const address =
    String(customer.address || "Not provided");
  const phone =
    String(customer.phone || "Not provided");
  const note =
    String(customer.note || "None");
  const total = Number(order.total || 0);
  const itemsHtml =
    buildOrderEmailItems(order.items);

  const safeName = escapeEmailHtml(customerName);
  const safeOrderNumber = escapeEmailHtml(orderNumber);
  const safeReference = escapeEmailHtml(paymentReference);
  const safeAddress = escapeEmailHtml(address);
  const safePhone = escapeEmailHtml(phone);
  const safeNote = escapeEmailHtml(note);
  const totalText = `₦${total.toLocaleString("en-NG")}`;

  const customerHtml = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#111;line-height:1.6">
      <h1 style="font-size:24px;letter-spacing:1px">STAYUNKNOWN</h1>
      <h2>ORDER CONFIRMED</h2>
      <p>Thank you for shopping with <strong>STAYUNKNOWN</strong> - ${safeName}.</p>
      <p>Your payment has been successfully confirmed.</p>

      <div style="background:#f7f7f7;padding:16px;margin:20px 0">
        <strong>Order number:</strong> ${safeOrderNumber}<br>
        <strong>Payment status:</strong> PAID<br>
        <strong>Payment reference:</strong> ${safeReference}
      </div>

      <h3>YOUR ORDER</h3>
      <table style="width:100%;border-collapse:collapse">
        <tbody>${itemsHtml}</tbody>
      </table>
      <p style="text-align:right;font-size:18px"><strong>Total: ${totalText}</strong></p>

      <h3>DELIVERY INFORMATION</h3>
      <p>
        <strong>Name:</strong> ${safeName}<br>
        <strong>Phone:</strong> ${safePhone}<br>
        <strong>Address:</strong> ${safeAddress}<br>
        <strong>Order note:</strong> ${safeNote}
      </p>

      <p>Thanks again for shopping with STAYUNKNOWN.</p>
    </div>`;

  const storeHtml = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#111;line-height:1.6">
      <h1 style="font-size:24px;letter-spacing:1px">STAYUNKNOWN</h1>
      <h2>NEW ORDER — PAID</h2>
      <p><strong>${safeName}</strong> has placed a successful order.</p>

      <div style="background:#f7f7f7;padding:16px;margin:20px 0">
        <strong>Order number:</strong> ${safeOrderNumber}<br>
        <strong>Customer email:</strong> ${escapeEmailHtml(customerEmail || "Not provided")}<br>
        <strong>Payment reference:</strong> ${safeReference}<br>
        <strong>Total:</strong> ${totalText}
      </div>

      <h3>PRODUCTS</h3>
      <table style="width:100%;border-collapse:collapse">
        <tbody>${itemsHtml}</tbody>
      </table>

      <h3>DELIVERY INFORMATION</h3>
      <p>
        <strong>Name:</strong> ${safeName}<br>
        <strong>Email:</strong> ${escapeEmailHtml(customerEmail || "Not provided")}<br>
        <strong>Phone:</strong> ${safePhone}<br>
        <strong>Address:</strong> ${safeAddress}<br>
        <strong>Order note:</strong> ${safeNote}
      </p>
    </div>`;

  const sends = [];

  if (customerEmail) {
    sends.push(
      sendResendEmail({
        to: customerEmail,
        subject: `STAYUNKNOWN — Order ${orderNumber} Confirmed`,
        html: customerHtml
      })
    );
  }

  sends.push(
    sendResendEmail({
      to: STORE_EMAIL,
      subject: `STAYUNKNOWN — NEW PAID ORDER ${orderNumber}`,
      html: storeHtml
    })
  );

  await Promise.all(sends);
}


app.use(cors());

/* Parse JSON before authenticated account APIs. The Paystack webhook is
   intentionally excluded because it must receive the original raw body. */
app.use((req, res, next) => {
  if (req.path === "/api/paystack/webhook") return next();
  return express.json({ limit: "8mb" })(req, res, next);
});

function deliveryStatusLabel(status) {
  const value = String(status || "").toUpperCase();
  if (value === "PROCESSING") return "ORDER BEING PREPARED";
  if (value === "SHIPPED") return "ORDER SHIPPED";
  if (value === "DELIVERED") return "ORDER DELIVERED";
  return `ORDER ${value || "UPDATED"}`;
}

async function sendOrderStatusEmail(order, deliveryStatus, delivery = {}) {
  const customer = order?.customer || {};
  const customerEmail = String(customer.email || "").trim().toLowerCase();
  if (!customerEmail) return;
  const status = String(deliveryStatus || "").toUpperCase();
  if (!["PROCESSING", "SHIPPED", "DELIVERED"].includes(status)) return;

  const customerName = escapeEmailHtml(String(customer.name || "Customer").trim() || "Customer");
  const orderNumber = escapeEmailHtml(String(order.orderNumber || order.paymentReference || order.id || ""));
  const statusTitle = deliveryStatusLabel(status);
  const estimatedDelivery = escapeEmailHtml(String(delivery.estimatedDelivery || order.estimatedDelivery || "To be updated"));
  const courier = escapeEmailHtml(String(delivery.courier || order.courier || "STAYUNKNOWN DELIVERY"));
  const trackingNumber = escapeEmailHtml(String(delivery.trackingNumber || order.trackingNumber || ""));
  const deliveryNote = escapeEmailHtml(String(delivery.note || order.deliveryNote || ""));
  const itemsHtml = buildOrderEmailItems(order.items);
  const statusMessage = status === "PROCESSING"
    ? "Your STAYUNKNOWN order is now being prepared."
    : status === "SHIPPED"
      ? "Your STAYUNKNOWN order has been shipped and is on the way."
      : "Your STAYUNKNOWN order has been marked as delivered.";
  const extraDetails = status === "DELIVERED" ? "" : `
    <div style="background:#f7f7f7;padding:16px;margin:20px 0">
      <strong>Estimated delivery:</strong> ${estimatedDelivery}<br>
      <strong>Courier:</strong> ${courier}
      ${trackingNumber ? `<br><strong>Tracking number:</strong> ${trackingNumber}` : ""}
      ${deliveryNote ? `<br><strong>Delivery note:</strong> ${deliveryNote}` : ""}
    </div>`;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#111;line-height:1.6">
      <h1 style="font-size:24px;letter-spacing:1px">STAYUNKNOWN</h1>
      <h2>${escapeEmailHtml(statusTitle)}</h2>
      <p>Hello <strong>${customerName}</strong>,</p>
      <p>${statusMessage}</p>
      <div style="background:#f7f7f7;padding:16px;margin:20px 0">
        <strong>Order number:</strong> ${orderNumber}<br>
        <strong>Status:</strong> ${escapeEmailHtml(status)}
      </div>
      <h3>YOUR ORDER</h3>
      <table style="width:100%;border-collapse:collapse">${itemsHtml}</table>
      ${extraDetails}
      <p>Thank you for shopping with <strong>STAYUNKNOWN</strong>.</p>
    </div>`;

  await sendResendEmail({
    to: customerEmail,
    subject: `STAYUNKNOWN — ${statusTitle}${orderNumber ? ` — ${orderNumber}` : ""}`,
    html
  });
}

async function createOrderStatusNotification(order, deliveryStatus, delivery = {}) {
  const firestore = initFirebase();
  const uid = String(order?.customer?.uid || "").trim();
  if (!firestore || !uid) return null;
  const status = String(deliveryStatus || "").toUpperCase();
  if (!["PROCESSING", "SHIPPED", "DELIVERED"].includes(status)) return null;

  const notification = {
    uid,
    orderId: String(order.id || ""),
    orderNumber: String(order.orderNumber || order.paymentReference || order.id || ""),
    title: deliveryStatusLabel(status),
    message: status === "PROCESSING"
      ? "Your STAYUNKNOWN order is now being prepared."
      : status === "SHIPPED"
        ? "Your STAYUNKNOWN order has been shipped and is on the way."
        : "Your STAYUNKNOWN order has been marked as delivered.",
    deliveryStatus: status,
    estimatedDelivery: String(delivery.estimatedDelivery || "").trim(),
    courier: String(delivery.courier || "").trim(),
    trackingNumber: String(delivery.trackingNumber || "").trim(),
    deliveryNote: String(delivery.note || "").trim(),
    read: false,
    readAt: null,
    createdAt: new Date().toISOString()
  };
  const doc = await firestore.collection("notifications").add(notification);
  return { id: doc.id, ...notification };
}

app.get("/api/wishlist", requireFirebaseUser, async (req, res) => {
  try {
    const firestore = initFirebase();
    if (!firestore) return res.status(503).json({ error: "Firebase is not configured." });
    const uid = String(req.firebaseUser.uid || "").trim();
    const snap = await firestore.collection("users").doc(uid).get();
    const data = snap.exists ? (snap.data() || {}) : {};
    const wishlistIds = Array.isArray(data.wishlistIds) ? data.wishlistIds.slice(0, 100) : [];
    return res.json({ ok: true, wishlistIds });
  } catch (error) {
    console.error("Wishlist load error:", error);
    return res.status(500).json({ error: "Unable to load wishlist." });
  }
});

app.put("/api/wishlist", requireFirebaseUser, async (req, res) => {
  try {
    const firestore = initFirebase();
    if (!firestore) return res.status(503).json({ error: "Firebase is not configured." });
    const uid = String(req.firebaseUser.uid || "").trim();
    const incoming = Array.isArray(req.body?.wishlistIds) ? req.body.wishlistIds : [];
    const wishlistIds = [...new Set(incoming.map(id => String(id || "").trim()).filter(Boolean))].slice(0, 100);
    await firestore.collection("users").doc(uid).set({ wishlistIds, updatedAt: new Date().toISOString() }, { merge: true });
    return res.json({ ok: true, wishlistIds });
  } catch (error) {
    console.error("Wishlist save error:", error);
    return res.status(500).json({ error: "Unable to save wishlist." });
  }
});

app.get("/api/profile", requireFirebaseUser, async (req,res)=>{try{const firestore=initFirebase();if(!firestore)return res.status(503).json({error:"Firebase is not configured."});const uid=String(req.firebaseUser.uid||"").trim();const snap=await firestore.collection("users").doc(uid).get();const d=snap.exists?(snap.data()||{}):{};return res.json({ok:true,profile:{phone:String(d.phone||"").trim(),address:String(d.address||"").trim()}})}catch(e){console.error("Profile load error:",e);return res.status(500).json({error:"Unable to load saved checkout information."})}});
app.put("/api/profile", requireFirebaseUser, async (req,res)=>{try{const firestore=initFirebase();if(!firestore)return res.status(503).json({error:"Firebase is not configured."});const uid=String(req.firebaseUser.uid||"").trim();const phone=String(req.body?.phone||"").trim().slice(0,60);const address=String(req.body?.address||"").trim().slice(0,500);await firestore.collection("users").doc(uid).set({phone,address,updatedAt:new Date().toISOString()},{merge:true});return res.json({ok:true,profile:{phone,address}})}catch(e){console.error("Profile save error:",e);return res.status(500).json({error:"Unable to save checkout information."})}});
app.get("/api/notifications", requireFirebaseUser, async (req, res) => {
  try {
    const firestore = initFirebase();
    if (!firestore) return res.status(503).json({ error: "Firebase is not configured." });
    const uid = String(req.firebaseUser.uid || "").trim();
    const snapshot = await firestore.collection("notifications").where("uid", "==", uid).get();
    const notifications = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .slice(0, 100);
    return res.json({ ok: true, notifications });
  } catch (error) {
    console.error("Notification load error:", error);
    return res.status(500).json({ error: "Unable to load notifications." });
  }
});

app.patch("/api/notifications/:notificationId/read", requireFirebaseUser, async (req, res) => {
  try {
    const firestore = initFirebase();
    if (!firestore) return res.status(503).json({ error: "Firebase is not configured." });
    const ref = firestore.collection("notifications").doc(req.params.notificationId);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Notification not found." });
    const notification = snap.data() || {};
    if (String(notification.uid || "") !== String(req.firebaseUser.uid || "")) {
      return res.status(403).json({ error: "You are not allowed to update this notification." });
    }
    const readAt = new Date().toISOString();
    await ref.update({ read: true, readAt });
    return res.json({ ok: true, notification: { id: snap.id, ...notification, read: true, readAt } });
  } catch (error) {
    console.error("Notification read error:", error);
    return res.status(500).json({ error: "Unable to mark notification as read." });
  }
});


/*
  Trusted server-side product catalogue.
*/
const catalogPath = path.join(__dirname, "catalog.json");
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));

let mergedPublicCache=null, mergedPublicCacheAt=0, mergedPublicPromise=null;
let mergedAdminCache=null, mergedAdminCacheAt=0, mergedAdminPromise=null;
let publicCollectionsCache=null, publicCollectionsCacheAt=0, publicCollectionsPromise=null;
let adminCollectionsCache=null, adminCollectionsCacheAt=0, adminCollectionsPromise=null;
const CATALOG_CACHE_MS=30000;
let publicCollectionDocsCache=null, publicCollectionDocsCacheAt=0, publicCollectionDocsPromise=null;

function normalizeCollectionRecord(raw,idFallback=''){
  const c=(raw&&typeof raw==='object'&&!Array.isArray(raw))?raw:{};
  let rawProductIds=c.productIds;
  if(typeof rawProductIds==='string'){
    try{rawProductIds=JSON.parse(rawProductIds)}catch(_){rawProductIds=rawProductIds.split(',').map(x=>x.trim()).filter(Boolean)}
  }
  if(rawProductIds&&typeof rawProductIds==='object'&&!Array.isArray(rawProductIds)){
    rawProductIds=Object.values(rawProductIds);
  }
  const productIds=Array.isArray(rawProductIds)
    ? rawProductIds.map(x=>String(x?.id??x??'').trim()).filter(Boolean)
    : [];
  const hidden=c.hidden===true||c.hidden===1||String(c.hidden??'').trim().toLowerCase()==='true';
  const limited=c.limited===true||c.limited===1||String(c.limited??'').trim().toLowerCase()==='true';
  const order=Number(c.order);
  return {
    id:String(c.id??idFallback??'').trim(),
    name:String(c.name??c.title??'').trim().slice(0,120),
    title:String(c.title??c.name??'').trim().slice(0,120),
    description:String(c.description??'').trim().slice(0,3000),
    image:String(c.image??c.imageUrl??c.artwork??'').trim(),
    imageUrl:String(c.imageUrl??c.image??c.artwork??'').trim(),
    productIds:[...new Set(productIds)],
    hidden,
    limited,
    order:Number.isFinite(order)?order:0,
    createdAt:c.createdAt??null,
    updatedAt:c.updatedAt??null
  };
}

function invalidateCatalogCaches(){
  mergedPublicCache=null;mergedAdminCache=null;publicCollectionsCache=null;adminCollectionsCache=null;publicCollectionDocsCache=null;publicCollectionDocsCacheAt=0;publicCollectionDocsPromise=null;
  mergedPublicCacheAt=0;mergedAdminCacheAt=0;publicCollectionsCacheAt=0;adminCollectionsCacheAt=0;
  mergedPublicPromise=null;mergedAdminPromise=null;publicCollectionsPromise=null;adminCollectionsPromise=null;
}

/*
  Firebase Admin
*/
let db = null;

// Short-lived token cache: repeated admin navigation should not make Firebase
// verify the exact same ID token again and again. The token still comes from
// Firebase and the cache expires quickly.
const verifiedTokenCache = new Map();
const VERIFIED_TOKEN_CACHE_MS = 30000;

function initFirebase() {
  if (db) return db;

  if (
    !process.env.FIREBASE_PROJECT_ID ||
    !process.env.FIREBASE_CLIENT_EMAIL ||
    !process.env.FIREBASE_PRIVATE_KEY
  ) {
    console.warn("Firebase environment variables are not configured yet.");
    return null;
  }

  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n")
      })
    });
  }

  db = admin.firestore();
  return db;
}

const expo = new Expo();

async function sendPushNotification({ uid, title, body, data = {} }) {
  const firestore = initFirebase();
  if (!firestore || !uid) return;

  const userRef = firestore.collection("users").doc(String(uid));
  const snap = await userRef.get();
  if (!snap.exists) return;

  const user = snap.data() || {};
  const tokens = Array.isArray(user.expoPushTokens)
    ? [...new Set(user.expoPushTokens.map(String).filter(Boolean))]
    : [];
  const validTokens = tokens.filter((token) => Expo.isExpoPushToken(token));
  if (!validTokens.length) return;

  const messages = validTokens.map((to) => ({
    to,
    sound: "default",
    title: String(title || "STAYUNKNOWN"),
    body: String(body || ""),
    data: data && typeof data === "object" ? data : {}
  }));

  const invalidTokens = new Set();
  for (const chunk of expo.chunkPushNotifications(messages)) {
    try {
      const receipts = await expo.sendPushNotificationsAsync(chunk);
      receipts.forEach((receipt, index) => {
        if (receipt?.status === "error" && receipt?.details?.error === "DeviceNotRegistered") {
          const token = chunk[index]?.to;
          if (token) invalidTokens.add(token);
        }
      });
    } catch (error) {
      console.error("Expo push send error:", error);
    }
  }

  if (invalidTokens.size) {
    const cleaned = validTokens.filter((token) => !invalidTokens.has(token));
    await userRef.set({
      expoPushTokens: cleaned,
      updatedAt: new Date().toISOString()
    }, { merge: true });
  }
}

/*
  Firebase authentication middleware.
*/
async function requireFirebaseUser(req, res, next) {
  try {
    const authorization = String(
      req.headers.authorization || ""
    );

    if (!authorization.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Authentication required."
      });
    }

    const token = authorization.slice("Bearer ".length).trim();

    if (!token) {
      return res.status(401).json({
        error: "Authentication token is missing."
      });
    }

    const now = Date.now();
    const cached = verifiedTokenCache.get(token);
    if(cached && now-cached.cachedAt<VERIFIED_TOKEN_CACHE_MS && Number(cached.exp||0)*1000>now+5000){
      req.firebaseUser=cached.decoded;
      return next();
    }

    const firebase = initFirebase();

    if (!firebase) {
      return res.status(503).json({
        error: "Firebase is not configured on the server."
      });
    }

    const decoded = await admin.auth().verifyIdToken(token);
    verifiedTokenCache.set(token,{decoded,cachedAt:now,exp:decoded.exp});
    if(verifiedTokenCache.size>500){
      const firstKey=verifiedTokenCache.keys().next().value;
      if(firstKey)verifiedTokenCache.delete(firstKey);
    }
    req.firebaseUser = decoded;
    next();
  } catch (error) {
    console.error("Firebase authentication error:", error);
    return res.status(401).json({
      error: "Invalid or expired authentication token."
    });
  }
}

app.post("/api/push-token", requireFirebaseUser, async (req, res) => {
  try {
    const firestore = initFirebase();
    if (!firestore) return res.status(503).json({ error: "Firebase is not configured." });

    const uid = String(req.firebaseUser?.uid || "").trim();
    const token = String(req.body?.token || "").trim();
    if (!uid) return res.status(401).json({ error: "Authentication required." });
    if (!Expo.isExpoPushToken(token)) {
      return res.status(400).json({ error: "Invalid Expo push token." });
    }

    const ref = firestore.collection("users").doc(uid);
    const snap = await ref.get();
    const data = snap.exists ? (snap.data() || {}) : {};
    const existing = Array.isArray(data.expoPushTokens)
      ? data.expoPushTokens.map(String).filter(Boolean)
      : [];
    const expoPushTokens = [...new Set([...existing, token])].slice(-5);

    await ref.set({
      expoPushTokens,
      updatedAt: new Date().toISOString()
    }, { merge: true });

    return res.json({ ok: true });
  } catch (error) {
    console.error("Push token registration error:", error);
    return res.status(500).json({ error: "Unable to register push token." });
  }
});

/*
  Health check
*/
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "STAYUNKNOWN Paystack Backend",

    paystackConfigured: Boolean(
      process.env.PAYSTACK_SECRET_KEY
    ),

    firebaseConfigured: Boolean(
      process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY
    )
  });
});

/*
  Public catalogue endpoint.
*/
async function getMergedProducts({includeHidden=false}={}){
  const now=Date.now();
  const cache=includeHidden?mergedAdminCache:mergedPublicCache;
  const cacheAt=includeHidden?mergedAdminCacheAt:mergedPublicCacheAt;
  const pending=includeHidden?mergedAdminPromise:mergedPublicPromise;
  if(cache && now-cacheAt<CATALOG_CACHE_MS)return cache.map(p=>({...p,images:Array.isArray(p.images)?[...p.images]:[]}));
  if(pending)return pending;

  const load=(async()=>{
    const base=Array.isArray(catalog)?catalog.map(p=>({...p})):[];
    const firestore=initFirebase();
    const map=new Map(base.map(p=>[String(p.id),p]));
    if(firestore){
      try{
        const snap=await Promise.race([firestore.collection('products').get(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Firestore catalogue timeout')),3500))]);
        snap.docs.forEach(doc=>{const d=doc.data()||{};const id=String(d.id||doc.id);map.set(id,{...(map.get(id)||{}),...d,id});});
      }catch(error){console.warn('Firestore catalogue unavailable; serving local catalogue:',error.message||error);}
    }
    const list=[...map.values()].map(p=>{
      const image=String(p.image||'').trim(),image2=String(p.image2||'').trim();
      const images=Array.isArray(p.images)?p.images.map(x=>String(x||'').trim()).filter(Boolean).slice(0,2):[];
      const mergedImages=[...new Set([image,...images,image2].filter(Boolean))].slice(0,2);
      return {...p,image:mergedImages[0]||image,image2:mergedImages[1]||image2,images:mergedImages};
    });
    const isTrue=value=>value===true||value===1||String(value||'').trim().toLowerCase()==='true';
    const isHiddenProduct=p=>isTrue(p.hidden)||(Object.prototype.hasOwnProperty.call(p,'visibleInStore')&&!isTrue(p.visibleInStore));
    const result=includeHidden?list:list.filter(p=>!isHiddenProduct(p));
    if(includeHidden){mergedAdminCache=result;mergedAdminCacheAt=Date.now()}else{mergedPublicCache=result;mergedPublicCacheAt=Date.now()}
    return result.map(p=>({...p,images:Array.isArray(p.images)?[...p.images]:[]}));
  })();
  if(includeHidden)mergedAdminPromise=load;else mergedPublicPromise=load;
  try{return await load;}finally{if(includeHidden)mergedAdminPromise=null;else mergedPublicPromise=null;}
}

async function getPublicCollectionDocs(){
  const now=Date.now();
  if(publicCollectionDocsCache && now-publicCollectionDocsCacheAt<CATALOG_CACHE_MS) return publicCollectionDocsCache.map(c=>({...c,productIds:Array.isArray(c.productIds)?[...c.productIds]:[]}));
  if(publicCollectionDocsPromise) return publicCollectionDocsPromise;
  publicCollectionDocsPromise=(async()=>{
    const firestore=initFirebase();
    if(!firestore) return [];
    try{
      const snap=await Promise.race([firestore.collection('collections').get(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Firestore collections timeout')),8000))]);
      const list=snap.docs.map(d=>normalizeCollectionRecord(d.data(),d.id)).filter(c=>c.name&&!c.hidden);
      publicCollectionDocsCache=list; publicCollectionDocsCacheAt=Date.now();
      return list.map(c=>({...c,productIds:Array.isArray(c.productIds)?[...c.productIds]:[]}));
    }catch(e){
      console.warn('Public collection metadata read failed:',e.message||e);
      return publicCollectionDocsCache?publicCollectionDocsCache.map(c=>({...c,productIds:Array.isArray(c.productIds)?[...c.productIds]:[]})):[];
    }
  })();
  try{return await publicCollectionDocsPromise;}finally{publicCollectionDocsPromise=null;}
}

app.get("/api/catalog", async (_req, res) => {
  try {
    res.set('Cache-Control','no-store, max-age=0');
    const products=await getMergedProducts();
    res.json({products});
  } catch(error){
    console.error('Catalog error:',error);
    // Never leave the storefront waiting for a database error.
    const products=Array.isArray(catalog)?catalog:[];
    res.status(200).json({products});
  }
});

async function findProduct(productId){
  const products=await getMergedProducts({includeHidden:true});
  return products.find(product=>String(product.id)===String(productId));
}

async function buildTrustedItems(items){
  if(!Array.isArray(items)||items.length===0)throw new Error('Cart is empty.');
  const products=await getMergedProducts({includeHidden:true});
  const productMap=new Map(products.map(product=>[String(product.id),product]));
  return items.map(item=>{
    const product=productMap.get(String(item.productId));
    if(!product||product.hidden)throw new Error(`Product not found: ${item.productId}`);
    if(product.comingSoon)throw new Error(`${product.name} is coming soon.`);
    const quantity=Number(item.quantity);
    if(!Number.isInteger(quantity)||quantity<1||quantity>20)throw new Error(`Invalid quantity for ${product.name}.`);
    const stock=Number(product.stock);
    if(Number.isFinite(stock)&&quantity>stock)throw new Error(`${product.name} only has ${stock} left in stock.`);
    const size=String(item.size||'').trim(),color=String(item.color||'').trim();
    if(!size||!color)throw new Error(`Size and colour are required for ${product.name}.`);
    if(!Array.isArray(product.sizes)||!product.sizes.includes(size))throw new Error(`Invalid size for ${product.name}.`);
    if(!Array.isArray(product.colors)||!product.colors.includes(color))throw new Error(`Invalid colour for ${product.name}.`);
    return {productId:product.id,name:product.name,category:product.category,collection:product.collection||'',price:Number(product.price||0),quantity,size,color,lineTotal:Number(product.price||0)*quantity};
  });
}

/*
  Paystack API helper.
*/
async function paystackRequest(
  endpoint,
  options = {}
) {
  if (!process.env.PAYSTACK_SECRET_KEY) {
    throw new Error(
      "Paystack secret key is not configured."
    );
  }

  const response = await fetch(
    `https://api.paystack.co${endpoint}`,
    {
      ...options,

      headers: {
        Authorization:
          `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,

        "Content-Type":
          "application/json",

        ...(options.headers || {})
      }
    }
  );

  const data = await response.json();

  if (!response.ok || !data.status) {
    throw new Error(
      data.message ||
      "Paystack request failed."
    );
  }

  return data;
}

/*
  Create a pending order.
*/
async function createPendingOrder({
  reference,
  email,
  phone,
  uid,
  name,
  address,
  note,
  fulfilmentMethod = "",
  pickupOption = "",
  alternativeContact = "",
  deliveryNotes = "",
  items,
  total
}) {
  const firestore = initFirebase();

  if (!firestore) {
    return null;
  }

  const order = {
    orderNumber: reference,

    paymentReference: reference,

    paymentStatus: "PENDING",

    paymentChannel: "",

    currency: "NGN",

    customer: {
      uid: uid || "",
      name: name || "",
      email: email || "",
      phone: phone || "",
      address: address || "",
      note: note || "",
      fulfilmentMethod: fulfilmentMethod || "",
      pickupOption: pickupOption || "",
      alternativeContact: alternativeContact || "",
      deliveryNotes: deliveryNotes || ""
    },

    fulfilmentMethod: fulfilmentMethod || "",
    pickupOption: pickupOption || "",
    alternativeContact: alternativeContact || "",
    deliveryNotes: deliveryNotes || "",
    deliveryStatus: "",
    fulfilmentStatus: "AWAITING_ARRANGEMENT",
    items,

    total,

    createdAt:
      new Date().toISOString(),

    updatedAt:
      new Date().toISOString()
  };

  const doc = await firestore.collection("orders").add(order);

  return {
    id: doc.id,
    ...order
  };
}

/*
  Initialize Paystack transaction.
*/
app.post(
  "/api/paystack/initialize",
  async (req, res) => {
    try {
      const {
        email,
        phone = "",
        name = "",
        address = "",
        note = "",
        fulfilmentMethod = "",
        pickupOption = "",
        alternativeContact = "",
        deliveryNotes = "",
        items,
        callbackUrl = "",
        userId = "",
        promoCode = ""
      } = req.body || {};

      const cleanEmail =
        String(email || "")
          .trim()
          .toLowerCase();

      if (
        !cleanEmail ||
        !cleanEmail.includes("@")
      ) {
        return res.status(400).json({
          error:
            "A valid email address is required."
        });
      }

      const trustedItems =
        await buildTrustedItems(items);

      const subtotal =
        trustedItems.reduce(
          (sum, item) =>
            sum + item.lineTotal,
          0
        );

      let appliedPromo = null;
      let discount = 0;
      const cleanPromoCode = String(promoCode || "").trim().toUpperCase();
      if (cleanPromoCode) {
        const promo = promoCodes.get(cleanPromoCode);
        if (!promo || !promoIsCurrentlyActive(promo)) {
          return res.status(400).json({ error: "Invalid or expired promo code." });
        }
        const promoItems = trustedItems.map(item => ({
          id: item.productId,
          price: item.price,
          quantity: item.quantity,
          collection: item.collection,
          category: item.category
        }));
        const promoResult = promoDiscount(promo, promoItems);
        if (Number(promo.minOrder || 0) > promoResult.eligibleSubtotal) {
          return res.status(400).json({ error: `Minimum eligible order is ₦${Number(promo.minOrder).toLocaleString()}.` });
        }
        discount = Math.min(subtotal, Number(promoResult.discount || 0));
        appliedPromo = { code: promo.code, type: promo.type, value: promo.value, discount, eligibleSubtotal: promoResult.eligibleSubtotal };
      }

      const total = Math.max(0, subtotal - discount);

      const reference =
        `SU-${Date.now()}-${crypto
          .randomBytes(5)
          .toString("hex")
          .toUpperCase()}`;

      const cleanPhone =
        String(phone || "").trim();

      const cleanName =
        String(name || "").trim();

      const cleanAddress =
        String(address || "").trim();

      const cleanNote =
        String(note || "").trim();
      const cleanFulfilmentMethod = String(fulfilmentMethod || "").trim().toLowerCase();
      const cleanPickupOption = String(pickupOption || "").trim().toLowerCase();
      const cleanAlternativeContact = String(alternativeContact || "").trim().slice(0, 40);
      const cleanDeliveryNotes = String(deliveryNotes || "").trim().slice(0, 1000);
      if (!['pickup', 'delivery'].includes(cleanFulfilmentMethod)) {
        return res.status(400).json({ error: "Choose pickup or delivery before continuing." });
      }
      if (cleanFulfilmentMethod === 'pickup' && !['tasued-school-gate', 'park-pickup', 'agreed-meetup'].includes(cleanPickupOption)) {
        return res.status(400).json({ error: "Choose a valid pickup arrangement." });
      }

      const cleanUserId =
        String(userId || "").trim();

      const metadata = {
        store: "STAYUNKNOWN",

        reference,

        email: cleanEmail,

        phone: cleanPhone,

        name: cleanName,

        address: cleanAddress,

        note: cleanNote,
        fulfilmentMethod: cleanFulfilmentMethod,
        pickupOption: cleanPickupOption,
        alternativeContact: cleanAlternativeContact,
        deliveryNotes: cleanDeliveryNotes,

        userId: cleanUserId,

        promo: appliedPromo,

        items:
          trustedItems.map(item => ({
            productId: item.productId,
            name: item.name,
            category: item.category,
            price: item.price,
            quantity: item.quantity,
            size: item.size,
            color: item.color,
            lineTotal: item.lineTotal
          }))
      };

      await createPendingOrder({
        reference,
        email: cleanEmail,
        phone: cleanPhone,
        uid: cleanUserId,
        name: cleanName,
        address: cleanAddress,
        note: cleanNote,
        fulfilmentMethod: cleanFulfilmentMethod,
        pickupOption: cleanPickupOption,
        alternativeContact: cleanAlternativeContact,
        deliveryNotes: cleanDeliveryNotes,
        items: trustedItems,
        total,
        promo: appliedPromo
      });

      const result =
        await paystackRequest(
          "/transaction/initialize",
          {
            method: "POST",

            body: JSON.stringify({
              email: cleanEmail,

              amount:
                total * 100,

              currency: "NGN",

              reference,

              callback_url:
                callbackUrl ||
                undefined,

              metadata
            })
          }
        );

      res.json({
        ok: true,

        reference,

        access_code:
          result.data.access_code,

        authorization_url:
          result.data.authorization_url,

        amount: total,

        currency: "NGN"
      });
    } catch (error) {
      console.error(
        "Paystack initialization error:",
        error
      );

      res.status(400).json({
        error:
          error.message ||
          "Unable to initialize payment."
      });
    }
  }
);

/*
  Update an existing order's payment status.
*/
async function updateOrderStatus(
  reference,
  status,
  transaction = null
) {
  const firestore = initFirebase();

  if (!firestore) {
    return null;
  }

  const snapshot =
    await firestore
      .collection("orders")
      .where(
        "paymentReference",
        "==",
        reference
      )
      .limit(1)
      .get();

  if (snapshot.empty) {
    return null;
  }

  const doc =
    snapshot.docs[0];

  const updates = {
    paymentStatus: status,

    updatedAt:
      new Date().toISOString()
  };

  if (transaction) {
    updates.paymentChannel =
      transaction.channel || "";

    if (transaction.paid_at) {
      updates.paidAt =
        transaction.paid_at;
    }
  }

  await doc.ref.update(updates);

  return {
    id: doc.id,
    ...doc.data(),
    ...updates
  };
}

/*
  Verify Paystack transaction.
*/
app.post(
  "/api/paystack/verify",
  async (req, res) => {
    try {
      const reference =
        String(
          req.body?.reference || ""
        ).trim();

      if (!reference) {
        return res.status(400).json({
          error:
            "Payment reference is required."
        });
      }

      const result =
        await paystackRequest(
          `/transaction/verify/${encodeURIComponent(
            reference
          )}`
        );

      const transaction =
        result.data;

      const paid =
        transaction.status ===
          "success" &&
        transaction.currency ===
          "NGN";

      if (!paid) {
        const failedOrder =
          await updateOrderStatus(
            reference,
            "FAILED",
            transaction
          );

        return res.json({
          paid: false,

          status:
            transaction.status ||
            "unknown",

          order:
            failedOrder || {
              paymentReference:
                reference,

              paymentStatus:
                "FAILED"
            }
        });
      }

      const order =
        await savePaidOrder(
          transaction
        );

      res.json({
        paid: true,

        order
      });
    } catch (error) {
      console.error(
        "Payment verification error:",
        error
      );

      res.status(400).json({
        error:
          error.message ||
          "Unable to verify payment."
      });
    }
  }
);

async function decrementInventoryForOrder(firestore, items){
  if(!firestore||!Array.isArray(items)||!items.length)return;
  await firestore.runTransaction(async transaction=>{
    const refs=items.map(item=>firestore.collection('products').doc(String(item.productId)));
    const snaps=[];
    for(const ref of refs) snaps.push(await transaction.get(ref));
    for(let i=0;i<items.length;i++){
      const item=items[i], ref=refs[i], snap=snaps[i];
      const base=Array.isArray(catalog)?catalog.find(p=>String(p.id)===String(item.productId))||{}:{};
      const current=snap.exists?{...base,...snap.data()}:base;
      const stock=Number(current.stock);
      if(!Number.isFinite(stock)) continue;
      const next=stock-Number(item.quantity||0);
      if(next<0) throw new Error(`${current.name||item.name} is no longer available in the requested quantity.`);
      transaction.set(ref,{id:String(item.productId),stock:next,updatedAt:new Date().toISOString()},{merge:true});
    }
  });
}

/*
  Assign a customer-facing order number and an all-time successful-order
  ordinal exactly once. Both counters and the order update are atomic.
  Daily numbering uses the Africa/Lagos calendar date.
*/
async function assignSuccessfulOrderIdentity(firestore, orderRef) {
  const orderCounterRef = firestore.collection("systemCounters").doc("successfulOrders");
  const now = new Date();
  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(now).replaceAll("-", "");
  const dailyCounterRef = firestore.collection("dailyOrderCounters").doc(dateKey);
  // Seed counters from already-paid legacy orders only on first use.
  const [allCounterSeed, dailyCounterSeed] = await Promise.all([orderCounterRef.get(), dailyCounterRef.get()]);
  let legacyAllTime = 0;
  let legacyToday = 0;
  if (!allCounterSeed.exists || !dailyCounterSeed.exists) {
    const legacyPaidSnapshot = await firestore.collection("orders").get();
    const legacyPaidOrders = legacyPaidSnapshot.docs.filter(doc => {
      const data = doc.data() || {};
      return doc.id !== orderRef.id && ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"].includes(String(data.paymentStatus || "").toUpperCase());
    });
    legacyAllTime = legacyPaidOrders.length;
    legacyToday = legacyPaidOrders.filter(doc => {
      const data = doc.data() || {};
      const stamp = data.paidAt || data.createdAt || "";
      if (!stamp) return false;
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(stamp)).replaceAll("-", "") === dateKey;
    }).length;
  }
  return firestore.runTransaction(async tx => {
    const [orderSnap, allSnap, dailySnap] = await Promise.all([tx.get(orderRef), tx.get(orderCounterRef), tx.get(dailyCounterRef)]);
    if (!orderSnap.exists) throw new Error("Cannot number an order that does not exist.");
    const existing = orderSnap.data() || {};
    if (existing.successfulOrderOrdinal && existing.orderNumber && String(existing.orderNumber).startsWith("SU-")) {
      return { orderNumber: existing.orderNumber, successfulOrderOrdinal: Number(existing.successfulOrderOrdinal), dailyOrderSequence: Number(existing.dailyOrderSequence || 0), milestone: Number(existing.successfulOrderOrdinal) };
    }
    const allTime = (allSnap.exists ? Number(allSnap.data()?.count || 0) : legacyAllTime) + 1;
    const daily = (dailySnap.exists ? Number(dailySnap.data()?.count || 0) : legacyToday) + 1;
    const orderNumber = `SU-${dateKey}-${String(daily).padStart(4, "0")}`;
    const timestamp = new Date().toISOString();
    tx.set(orderCounterRef, { count: allTime, updatedAt: timestamp }, { merge: true });
    tx.set(dailyCounterRef, { count: daily, date: dateKey, updatedAt: timestamp }, { merge: true });
    tx.update(orderRef, { orderNumber, successfulOrderOrdinal: allTime, dailyOrderSequence: daily, successfulOrderAt: timestamp, updatedAt: timestamp });
    return { orderNumber, successfulOrderOrdinal: allTime, dailyOrderSequence: daily, milestone: allTime };
  });
}

/*
  Save/update verified payment.
*/
async function savePaidOrder(
  transaction
) {
  const reference =
    transaction.reference;

  const metadata =
    typeof transaction.metadata ===
    "string"
      ? JSON.parse(
          transaction.metadata ||
          "{}"
        )
      : transaction.metadata ||
        {};

  const items =
    Array.isArray(metadata.items)
      ? metadata.items
      : [];

  const totalNaira =
    Number(transaction.amount) /
    100;

  const firestore =
    initFirebase();

  if (!firestore) {
    return {
      id: reference,

      orderNumber:
        reference,

      paymentReference:
        reference,

      paymentStatus:
        "PAID",

      paymentChannel:
        transaction.channel ||
        "",

      currency:
        transaction.currency ||
        "NGN",

      customer: {
        uid:
          metadata.userId ||
          "",

        name:
          metadata.name ||
          "Customer",

        email:
          transaction.customer?.email ||
          metadata.email ||
          "",

        phone:
          metadata.phone ||
          transaction.customer?.phone ||
          "",

        address:
          metadata.address ||
          "",

        note:
          metadata.note ||
          ""
      },

      items,

      total:
        totalNaira,

      paidAt:
        transaction.paid_at ||
        new Date().toISOString(),

      createdAt:
        new Date().toISOString()
    };
  }

  const existing =
    await firestore
      .collection("orders")
      .where(
        "paymentReference",
        "==",
        reference
      )
      .limit(1)
      .get();

  if (!existing.empty) {
    const doc =
      existing.docs[0];

    const existingData =
      doc.data() || {};

    const existingCustomer =
      existingData.customer || {};

    const updatedCustomer = {
      ...existingCustomer,

      uid:
        existingCustomer.uid ||
        metadata.userId ||
        "",

      name:
        existingCustomer.name ||
        metadata.name ||
        "Customer",

      email:
        existingCustomer.email ||
        transaction.customer?.email ||
        metadata.email ||
        "",

      phone:
        existingCustomer.phone ||
        metadata.phone ||
        transaction.customer?.phone ||
        "",

      address:
        existingCustomer.address ||
        metadata.address ||
        "",

      note:
        existingCustomer.note ||
        metadata.note ||
        "",
      fulfilmentMethod: existingCustomer.fulfilmentMethod || metadata.fulfilmentMethod || "",
      pickupOption: existingCustomer.pickupOption || metadata.pickupOption || "",
      alternativeContact: existingCustomer.alternativeContact || metadata.alternativeContact || "",
      deliveryNotes: existingCustomer.deliveryNotes || metadata.deliveryNotes || ""
    };

    if(!existingData.inventoryAdjustedAt){
      await decrementInventoryForOrder(firestore, existingData.items?.length?existingData.items:items);
    }

    const updates = {
      paymentStatus:
        "PAID",

      inventoryAdjustedAt: existingData.inventoryAdjustedAt || new Date().toISOString(),

      paymentChannel:
        transaction.channel ||
        "",

      currency:
        transaction.currency ||
        "NGN",

      customer:
        updatedCustomer,
      fulfilmentMethod: existingData.fulfilmentMethod || metadata.fulfilmentMethod || "",
      pickupOption: existingData.pickupOption || metadata.pickupOption || "",
      alternativeContact: existingData.alternativeContact || metadata.alternativeContact || "",
      deliveryNotes: existingData.deliveryNotes || metadata.deliveryNotes || "",
      deliveryStatus: existingData.deliveryStatus || "PAID",
      fulfilmentStatus: existingData.fulfilmentStatus || "AWAITING_ARRANGEMENT",

      items:
        existingData.items?.length
          ? existingData.items
          : items,

      total:
        totalNaira,

      paidAt:
        transaction.paid_at ||
        new Date().toISOString(),

      updatedAt:
        new Date().toISOString()
    };

    await doc.ref.update(
      updates
    );

    const identity = await assignSuccessfulOrderIdentity(firestore, doc.ref);
    const savedOrder = {
      id: doc.id,
      ...existingData,
      ...updates,
      ...identity
    };

    try {
      if (!existingData.confirmationEmailSentAt) {
        await sendOrderConfirmationEmails(
          savedOrder
        );

        await doc.ref.update({
          confirmationEmailSentAt:
            new Date().toISOString()
        });
      }
    } catch (emailError) {
      console.error(
        "Order confirmation email error:",
        emailError
      );
    }

    return savedOrder;
  }

  await decrementInventoryForOrder(firestore, items);

  const order = {
    orderNumber:
      reference,

    paymentReference:
      reference,

    paymentStatus:
      "PAID",

    paymentChannel:
      transaction.channel ||
      "",

    currency:
      transaction.currency ||
      "NGN",

    customer: {
      uid:
        metadata.userId ||
        "",

      name:
        metadata.name ||
        "Customer",

      email:
        transaction.customer?.email ||
        metadata.email ||
        "",

      phone:
        metadata.phone ||
        transaction.customer?.phone ||
        "",

      address:
        metadata.address ||
        "",
      note:
        metadata.note ||
        "",
      fulfilmentMethod: metadata.fulfilmentMethod || "",
      pickupOption: metadata.pickupOption || "",
      alternativeContact: metadata.alternativeContact || "",
      deliveryNotes: metadata.deliveryNotes || ""
    },
    fulfilmentMethod: metadata.fulfilmentMethod || "",
    pickupOption: metadata.pickupOption || "",
    alternativeContact: metadata.alternativeContact || "",
    deliveryNotes: metadata.deliveryNotes || "",
    deliveryStatus: "PAID",
    fulfilmentStatus: "AWAITING_ARRANGEMENT",

    items,

    total:
      totalNaira,

    paidAt:
      transaction.paid_at ||
      new Date().toISOString(),

    createdAt:
      new Date().toISOString(),

    updatedAt:
      new Date().toISOString(),

    inventoryAdjustedAt:
      new Date().toISOString()
  };

  const docRef = firestore.collection("orders").doc();
  await docRef.set(order);
  const identity = await assignSuccessfulOrderIdentity(firestore, docRef);

  const savedOrder = {
    id: docRef.id,
    ...order,
    ...identity
  };

  try {
    await docRef.update({
      confirmationEmailSentAt:
        new Date().toISOString()
    });

    await sendOrderConfirmationEmails(
      savedOrder
    );
  } catch (emailError) {
    console.error(
      "Order confirmation email error:",
      emailError
    );
  }

  return savedOrder;
}

/*
  Get orders belonging to the
  currently authenticated Firebase user.
*/
app.get(
  "/api/orders",
  requireFirebaseUser,
  async (req, res) => {
    try {
      const firestore =
        initFirebase();

      if (!firestore) {
        return res.status(503).json({
          error:
            "Firebase is not configured."
        });
      }

      const uid =
        req.firebaseUser.uid;

      const snapshot =
        await firestore
          .collection("orders")
          .where(
            "customer.uid",
            "==",
            uid
          )
          .get();

      const orders =
        snapshot.docs
          .map(doc => ({
            id: doc.id,
            ...doc.data()
          }))
          .sort(
            (a, b) =>
              String(
                b.createdAt || ""
              ).localeCompare(
                String(
                  a.createdAt || ""
                )
              )
          );

      res.json({
        ok: true,
        orders
      });
    } catch (error) {
      console.error(
        "Order history error:",
        error
      );

      res.status(500).json({
        error:
          "Unable to load order history."
      });
    }
  }
);

/*
  Get one order belonging to
  the authenticated user.
*/
app.get(
  "/api/orders/:orderId",
  requireFirebaseUser,
  async (req, res) => {
    try {
      const firestore =
        initFirebase();

      if (!firestore) {
        return res.status(503).json({
          error:
            "Firebase is not configured."
        });
      }

      const doc =
        await firestore
          .collection("orders")
          .doc(
            req.params.orderId
          )
          .get();

      if (!doc.exists) {
        return res.status(404).json({
          error:
            "Order not found."
        });
      }

      const order =
        doc.data();

      if (
        order.customer?.uid !==
        req.firebaseUser.uid
      ) {
        return res.status(403).json({
          error:
            "You are not allowed to view this order."
        });
      }

      res.json({
        ok: true,

        order: {
          id: doc.id,
          ...order
        }
      });
    } catch (error) {
      console.error(
        "Single order error:",
        error
      );

      res.status(500).json({
        error:
          "Unable to load order."
      });
    }
  }
);

/*
  ADMIN / DELIVERY MANAGEMENT

  ADMIN_EMAIL must be set in Render Environment Variables.
  Multiple admin emails can be separated with commas.
*/
function getAdminEmails() {
  return String(process.env.ADMIN_EMAIL || "")
    .split(",")
    .map(email => email.trim().toLowerCase())
    .filter(Boolean);
}

async function requireAdmin(req, res, next) {
  try {
    await new Promise((resolve, reject) => {
      requireFirebaseUser(req, res, err => {
        if (err) reject(err);
        else resolve();
      });
    });

    const email = String(
      req.firebaseUser?.email || ""
    ).trim().toLowerCase();

    const admins = getAdminEmails();

    if (!email || !admins.includes(email)) {
      return res.status(403).json({
        error: "Admin access required.",
        isAdmin: false
      });
    }

    req.isAdmin = true;
    next();
  } catch (error) {
    console.error(
      "Admin authentication error:",
      error
    );

    if (!res.headersSent) {
      return res.status(401).json({
        error:
          "Authentication required.",
        isAdmin: false
      });
    }
  }
}

app.get(
  "/api/admin/me",
  requireFirebaseUser,
  (req, res) => {
    const email = String(
      req.firebaseUser?.email || ""
    ).trim().toLowerCase();

    const isAdmin = Boolean(
      email &&
      getAdminEmails().includes(email)
    );

    res.json({
      ok: true,
      isAdmin,
      email
    });
  }
);

app.get(
  "/api/admin/orders",
  requireAdmin,
  async (_req, res) => {
    try {
      const firestore =
        initFirebase();

      if (!firestore) {
        return res.status(503).json({
          error:
            "Firebase is not configured."
        });
      }

      const snapshot =
        await firestore
          .collection("orders")
          .get();

      const orders =
        snapshot.docs
          .map(doc => ({
            id: doc.id,
            ...doc.data()
          }))
          .filter(order => {
            const paymentStatus =
              String(
                order.paymentStatus || ""
              ).toUpperCase();

            return (
              paymentStatus === "PAID" ||
              paymentStatus === "PROCESSING" ||
              paymentStatus === "SHIPPED" ||
              paymentStatus === "DELIVERED" ||
              Boolean(
                order.deliveryStatus
              )
            );
          })
          .sort((a, b) =>
            String(
              b.createdAt || ""
            ).localeCompare(
              String(
                a.createdAt || ""
              )
            )
          );

      return res.json({
        ok: true,
        orders
      });
    } catch (error) {
      console.error(
        "Admin orders error:",
        error
      );

      return res.status(500).json({
        error:
          "Unable to load delivery orders."
      });
    }
  }
);

async function notifyFulfilmentStatus(order, status, note = "") {
  const value = String(status || "").toUpperCase();
  const messages = {
    ARRANGEMENT_CONFIRMED: ["PICKUP / DELIVERY ARRANGEMENT CONFIRMED", "Your STAYUNKNOWN pickup or delivery arrangement has been confirmed."],
    AWAITING_DELIVERY_PAYMENT: ["DELIVERY PAYMENT REQUIRED", "Your delivery arrangement is ready. Please check your email or contact STAYUNKNOWN for the applicable delivery payment details."],
    READY_FOR_COLLECTION: ["YOUR ORDER IS READY FOR COLLECTION", "Your STAYUNKNOWN order is ready. Please check your collection arrangement and contact details."],
    DISPATCHED: ["YOUR ORDER HAS BEEN DISPATCHED", "Your STAYUNKNOWN order has been dispatched."],
    DELIVERED: ["YOUR ORDER HAS BEEN DELIVERED", "Your STAYUNKNOWN order has been marked as delivered."]
  };
  const details = messages[value];
  if (!details) return;
  const customer = order?.customer || {};
  const uid = String(customer.uid || "").trim();
  const email = String(customer.email || "").trim().toLowerCase();
  const orderNumber = String(order.orderNumber || order.paymentReference || order.id || "");
  const cleanNote = String(note || "").trim();
  const firestore = initFirebase();
  if (firestore && uid) {
    await firestore.collection("notifications").add({
      uid, orderId: String(order.id || ""), orderNumber, title: details[0],
      message: `${details[1]}${cleanNote ? ` ${cleanNote}` : ""}`,
      fulfilmentStatus: value, read: false, readAt: null, createdAt: new Date().toISOString()
    });
  }
  if (email) {
    await sendResendEmail({
      to: email,
      subject: `STAYUNKNOWN — ${details[0]} — ${orderNumber}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#171717;line-height:1.6"><h1>STAYUNKNOWN</h1><h2>${escapeEmailHtml(details[0])}</h2><p>Hello ${escapeEmailHtml(customer.name || "Customer")},</p><p>${escapeEmailHtml(details[1])}</p><p><strong>Order:</strong> ${escapeEmailHtml(orderNumber)}</p>${cleanNote ? `<p>${escapeEmailHtml(cleanNote)}</p>` : ""}<p>Thank you for shopping with STAYUNKNOWN.</p></div>`
    });
  }
  if (uid) {
    await sendPushNotification({ uid, title: details[0], body: details[1], data: { type: "order", orderId: String(order.id || ""), orderNumber } }).catch(error => console.error("Fulfilment push error:", error));
  }
}

app.patch(
  "/api/admin/orders/:orderId/delivery",
  requireAdmin,
  async (req, res) => {
    try {
      const firestore =
        initFirebase();

      if (!firestore) {
        return res.status(503).json({
          error:
            "Firebase is not configured."
        });
      }

      const allowedStatuses = [
        "PAID",
        "PROCESSING",
        "SHIPPED",
        "DELIVERED"
      ];

      const body =
        req.body || {};

      const deliveryStatus =
        String(
          body.deliveryStatus ||
          body.status ||
          "PAID"
        )
          .trim()
          .toUpperCase();

      if (
        !allowedStatuses.includes(
          deliveryStatus
        )
      ) {
        return res.status(400).json({
          error:
            "Invalid delivery status."
        });
      }

      const orderRef =
        firestore
          .collection("orders")
          .doc(
            req.params.orderId
          );

      const orderSnap =
        await orderRef.get();

      if (!orderSnap.exists) {
        return res.status(404).json({
          error:
            "Order not found."
        });
      }

      const existing =
        orderSnap.data() || {};

      const previousFulfilmentStatus = String(existing.fulfilmentStatus || "AWAITING_ARRANGEMENT").trim().toUpperCase();
      const previousStatus = String(
        existing.deliveryStatus ||
        existing.delivery?.status ||
        existing.paymentStatus ||
        "PAID"
      ).trim().toUpperCase();

      const now =
        new Date().toISOString();

      const allowedFulfilmentStatuses = [
        "AWAITING_ARRANGEMENT", "ARRANGEMENT_CONFIRMED",
        "AWAITING_DELIVERY_PAYMENT", "READY_FOR_COLLECTION",
        "DISPATCHED", "DELIVERED"
      ];
      const fulfilmentStatus = String(body.fulfilmentStatus || "AWAITING_ARRANGEMENT").trim().toUpperCase();
      if (!allowedFulfilmentStatuses.includes(fulfilmentStatus)) {
        return res.status(400).json({ error: "Invalid pickup or arrangement status." });
      }

      const delivery = {
        status:
          deliveryStatus,

        estimatedDelivery:
          String(
            body.estimatedDelivery ||
            ""
          ).trim(),

        courier:
          String(
            body.courier ||
            ""
          ).trim(),

        trackingNumber:
          String(
            body.trackingNumber ||
            ""
          ).trim(),

        note:
          String(
            body.deliveryNote ||
            body.note ||
            ""
          ).trim(),

        updatedAt:
          now,

        updatedBy:
          String(
            req.firebaseUser?.email ||
            ""
          )
            .trim()
            .toLowerCase()
      };

      await orderRef.update({
        deliveryStatus,
        fulfilmentStatus,
        delivery,
        estimatedDelivery: delivery.estimatedDelivery,
        courier: delivery.courier,
        trackingNumber: delivery.trackingNumber,
        deliveryNote: delivery.note,
        updatedAt: now
      });

      const updatedOrder = {
        id: orderSnap.id,
        ...existing,
        deliveryStatus,
        fulfilmentStatus,
        delivery,
        estimatedDelivery: delivery.estimatedDelivery,
        courier: delivery.courier,
        trackingNumber: delivery.trackingNumber,
        deliveryNote: delivery.note,
        updatedAt: now
      };

      if (fulfilmentStatus !== previousFulfilmentStatus) {
        try { await notifyFulfilmentStatus(updatedOrder, fulfilmentStatus, delivery.note); }
        catch (notificationError) { console.error("Fulfilment notification error:", notificationError); }
      }

      if (deliveryStatus !== previousStatus &&
          ["PROCESSING", "SHIPPED", "DELIVERED"].includes(deliveryStatus)) {
        try {
          await createOrderStatusNotification(updatedOrder, deliveryStatus, delivery);
        } catch (notificationError) {
          console.error("Order notification creation error:", notificationError);
        }
        try {
          await sendOrderStatusEmail(updatedOrder, deliveryStatus, delivery);
        } catch (emailError) {
          console.error("Order status email error:", emailError);
        }
        try {
          await sendPushNotification({
            uid: String(updatedOrder?.customer?.uid || ""),
            title: deliveryStatusLabel(deliveryStatus),
            body: deliveryStatus === "PROCESSING"
              ? "Your STAYUNKNOWN order is now being prepared."
              : deliveryStatus === "SHIPPED"
                ? "Your STAYUNKNOWN order has been shipped and is on the way."
                : "Your STAYUNKNOWN order has been marked as delivered.",
            data: {
              type: "order",
              orderId: String(updatedOrder?.id || ""),
              orderNumber: String(updatedOrder?.orderNumber || updatedOrder?.paymentReference || updatedOrder?.id || "")
            }
          });
        } catch (pushError) {
          console.error("Order push error:", pushError);
        }
      }

      return res.json({
        ok: true,
        order: updatedOrder
      });
    } catch (error) {
      console.error(
        "Admin delivery update error:",
        error
      );

      return res.status(500).json({
        error:
          "Unable to update delivery status."
      });
    }
  }
);

/*
  Paystack webhook.
*/
app.post(
  "/api/paystack/webhook",
  express.raw({
    type: "application/json"
  }),
  async (req, res) => {
    try {
      const signature =
        req.headers[
          "x-paystack-signature"
        ];

      if (
        !signature ||
        !process.env
          .PAYSTACK_SECRET_KEY
      ) {
        return res
          .status(401)
          .send(
            "Invalid signature"
          );
      }

      const expected =
        crypto
          .createHmac(
            "sha512",
            process.env
              .PAYSTACK_SECRET_KEY
          )
          .update(req.body)
          .digest("hex");

      const signatureBuffer =
        Buffer.from(
          String(signature)
        );

      const expectedBuffer =
        Buffer.from(expected);

      if (
        signatureBuffer.length !==
          expectedBuffer.length ||
        !crypto.timingSafeEqual(
          signatureBuffer,
          expectedBuffer
        )
      ) {
        return res
          .status(401)
          .send(
            "Invalid signature"
          );
      }

      const event =
        JSON.parse(
          req.body.toString(
            "utf8"
          )
        );

      if (
        event.event ===
        "charge.success"
      ) {
        await savePaidOrder(
          event.data
        );
      }

      if (
        event.event ===
        "charge.failed"
      ) {
        const reference =
          event.data?.reference;

        if (reference) {
          await updateOrderStatus(
            reference,
            "FAILED",
            event.data
          );
        }
      }

      res.sendStatus(200);
    } catch (error) {
      console.error(
        "Paystack webhook error:",
        error
      );

      res.sendStatus(500);
    }
  }
);


async function findUserUidByEmail(email){
  const clean=String(email||'').trim().toLowerCase();
  if(!clean)return '';
  try{
    const firestore=initFirebase();
    if(!firestore)return '';
    const snap=await firestore.collection('users').where('email','==',clean).limit(1).get();
    if(!snap.empty)return String(snap.docs[0].id);
  }catch(_){}
  try{
    const record=await admin.auth().getUserByEmail(clean);
    return String(record.uid||'');
  }catch(_){return ''}
}

// ---------- STAYUNKNOWN CUSTOMER SUPPORT / RESTOCK / PROMO ADDITIONS ----------
const supportTickets = new Map();

async function sendSupportEmail(to, subject, intro, ticket){
  const recipient=String(to||'').trim().toLowerCase();
  if(!recipient) return null;
  const replies=Array.isArray(ticket?.replies)?ticket.replies:[];
  const rows=replies.map(r=>`
    <div style="margin:12px 0;padding:12px;border:1px solid #ddd;border-radius:8px">
      <strong>${escapeEmailHtml(r.from||'ADMIN')}</strong>
      <div style="color:#666;font-size:12px;margin-top:4px">${escapeEmailHtml(r.createdAt||'')}</div>
      <p style="margin:8px 0 0;white-space:pre-wrap">${escapeEmailHtml(r.message||'')}</p>
    </div>`).join('');
  const html=`
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#111">
      <h2>${escapeEmailHtml(ticket?.subject||'STAYUNKNOWN SUPPORT')}</h2>
      <p>${escapeEmailHtml(intro||'There is an update on your support ticket.')}</p>
      <p><strong>Ticket:</strong> ${escapeEmailHtml(ticket?.id||'')}</p>
      <p><strong>Order:</strong> ${escapeEmailHtml(ticket?.orderNumber||'None attached')}</p>
      <div style="margin:18px 0;padding:14px;background:#f5f5f5;border-radius:8px">
        <strong>Original request</strong>
        <p style="white-space:pre-wrap">${escapeEmailHtml(ticket?.message||'')}</p>
      </div>
      ${rows}
      <p style="color:#666;font-size:12px">Reply through your STAYUNKNOWN support page to continue the conversation.</p>
    </div>`;
  return sendResendEmail({to:recipient,subject,html});
}

async function createSupportNotification({uid,ticketId,title,message,audience,orderNumber=''}) {
  const firestore=initFirebase();
  if(!firestore || !uid) return null;
  const notification={
    uid:String(uid),
    ticketId:String(ticketId||''),
    title:String(title||'SUPPORT UPDATE'),
    message:String(message||''),
    audience:String(audience||'customer'),
    orderNumber:String(orderNumber||''),
    read:false,
    createdAt:new Date().toISOString()
  };
  const doc=await firestore.collection('notifications').add(notification);
  return {id:doc.id,...notification};
}

async function loadSupportTicket(ticketId){
  const id=String(ticketId||'').trim();
  if(!id) return null;
  const firestore=initFirebase();
  if(firestore){
    const snap=await firestore.collection('supportTickets').doc(id).get();
    if(snap.exists) return {id:snap.id,...snap.data()};
  }
  return supportTickets.get(id)||null;
}

async function saveSupportTicket(ticket){
  const firestore=initFirebase();
  if(firestore){
    await firestore.collection('supportTickets').doc(String(ticket.id)).set(ticket,{merge:true});
  }
  supportTickets.set(String(ticket.id),ticket);
  return ticket;
}

async function listSupportTickets(){
  const firestore=initFirebase();
  if(firestore){
    const snap=await firestore.collection('supportTickets').get();
    return snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));
  }
  return [...supportTickets.values()].sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));
}
const restockSubscriptions = new Map();
const promoCodes = new Map([
  ['MOVEINSILENCE10',{code:'MOVEINSILENCE10',type:'percent',value:10,active:false,startsAt:null,endsAt:null,minOrder:0,maxUses:null,used:0,appliesTo:{type:'store',collection:null,productIds:[]}}],
  ['UNKNOWN10',{code:'UNKNOWN10',type:'percent',value:10,active:false,startsAt:null,endsAt:null,minOrder:0,maxUses:null,used:0,appliesTo:{type:'store',collection:null,productIds:[]}}]
]);

function authenticate(req,res,next){
  requireFirebaseUser(req,res,err=>{
    if(err)return next(err);
    const firebaseUser=req.firebaseUser||{};
    const email=String(firebaseUser.email||'').trim().toLowerCase();
    const isAdmin=getAdminEmails().includes(email);
    req.user={...firebaseUser,isAdmin};
    next();
  });
}

function safeCustomerEmail(req){
  return req.user?.email || req.body?.email || '';
}

app.post('/api/support', authenticate, async (req,res)=>{
  try{
    const {subject='',message='',orderNumber='',attachments=[]}=req.body||{};
    if(!String(message).trim()) return res.status(400).json({error:'Message is required.'});
    const cleanAttachments=Array.isArray(attachments)?attachments.slice(0,2).filter(a=>a&&String(a.dataUrl||'').startsWith('data:image/')).map(a=>({name:String(a.name||'').slice(0,120),type:String(a.type||'').slice(0,80),dataUrl:String(a.dataUrl||'').slice(0,230000)})):[];
    const now=new Date().toISOString();
    const id=`SUP-${Date.now()}-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
    const ticket={
      id,userId:String(req.user.uid||''),uid:String(req.user.uid||''),
      email:safeCustomerEmail(req),
      subject:String(subject).trim().slice(0,120)||'SUPPORT REQUEST',
      message:String(message).trim().slice(0,5000),
      orderNumber:String(orderNumber).trim().slice(0,80),
      attachments:cleanAttachments,replies:[],status:'OPEN',createdAt:now,updatedAt:now
    };
    await saveSupportTicket(ticket);
    const adminEmails=getAdminEmails();
    for(const email of adminEmails) await sendSupportEmail(email,ticket.subject,'A customer created a new support ticket.',ticket).catch(e=>console.error('Support admin email error:',e));
    if(ticket.email) await sendSupportEmail(ticket.email,ticket.subject,'Your STAYUNKNOWN support ticket has been created.',ticket).catch(e=>console.error('Support customer email error:',e));
    await Promise.all(adminEmails.map(async email=>{
      const adminUid=await findUserUidByEmail(email);
      if(adminUid) await createSupportNotification({uid:adminUid,ticketId:id,title:'NEW SUPPORT REQUEST',message:`New support request: ${ticket.subject}`,audience:'admin',orderNumber:ticket.orderNumber}).catch(()=>{});
    }));
    return res.json({ok:true,ticket});
  }catch(e){console.error('Support create error:',e);return res.status(500).json({error:'Unable to create support request.'})}
});

app.get('/api/support', authenticate, async (req,res)=>{
  try{
    const mine=(await listSupportTickets()).filter(t=>String(t.userId||t.uid||'')===String(req.user.uid||''));
    return res.json({tickets:mine});
  }catch(e){console.error('Support list error:',e);return res.status(500).json({error:'Unable to load support requests.'})}
});

app.post('/api/support/:ticketId/reply', authenticate, async (req,res)=>{
  try{
    const ticket=await loadSupportTicket(req.params.ticketId);
    if(!ticket)return res.status(404).json({error:'Support ticket not found.'});
    if(String(ticket.userId||ticket.uid||'')!==String(req.user.uid||''))return res.status(403).json({error:'You are not allowed to reply to this ticket.'});
    if(String(ticket.status||'').toUpperCase()==='CLOSED')return res.status(400).json({error:'This ticket is closed. Create a new ticket if you still need help.'});
    const message=String(req.body?.message||'').trim();
    if(!message)return res.status(400).json({error:'Message is required.'});
    const attachments=Array.isArray(req.body?.attachments)?req.body.attachments.slice(0,2).filter(a=>a&&String(a.dataUrl||'').startsWith('data:image/')).map(a=>({name:String(a.name||'').slice(0,120),type:String(a.type||'').slice(0,80),dataUrl:String(a.dataUrl||'').slice(0,230000)})):[];
    const reply={from:'CUSTOMER',message:message.slice(0,5000),attachments,createdAt:new Date().toISOString()};
    ticket.replies=Array.isArray(ticket.replies)?ticket.replies:[];
    ticket.replies.push(reply);ticket.status='OPEN';ticket.updatedAt=reply.createdAt;
    await saveSupportTicket(ticket);
    for(const email of getAdminEmails()) await sendSupportEmail(email,ticket.subject,'The customer replied to your support ticket.',ticket).catch(e=>console.error('Support admin reply email error:',e));
    for(const email of getAdminEmails()){
      const adminUid=await findUserUidByEmail(email);
      if(adminUid) await createSupportNotification({uid:adminUid,ticketId:ticket.id,title:'SUPPORT TICKET REPLY',message:`Customer replied to: ${ticket.subject}`,audience:'admin',orderNumber:ticket.orderNumber}).catch(()=>{});
    }
    return res.json({ok:true,ticket});
  }catch(e){console.error('Support customer reply error:',e);return res.status(500).json({error:'Unable to send reply.'})}
});

app.post('/api/restock-subscriptions', async (req,res)=>{
  try{
    const {productId,email}=req.body||{};
    if(!String(productId).trim() || !String(email).trim()) return res.status(400).json({error:'Product and email are required.'});
    const key=String(productId);
    const list=restockSubscriptions.get(key)||[];
    if(!list.includes(String(email).trim().toLowerCase())) list.push(String(email).trim().toLowerCase());
    restockSubscriptions.set(key,list);
    res.json({ok:true,subscribed:true});
  }catch(e){res.status(500).json({error:'Unable to save restock notification.'})}
});

function promoIsCurrentlyActive(p){
  const now=Date.now();
  if(!p || !p.active) return false;
  if(p.startsAt && now < Date.parse(p.startsAt)) return false;
  if(p.endsAt && now > Date.parse(p.endsAt)) return false;
  if(p.maxUses!=null && Number(p.used||0)>=Number(p.maxUses)) return false;
  return true;
}

function promoEligibleItems(promo, items){
  const scope=promo?.appliesTo||{type:'store'};
  if(scope.type==='store') return items;
  if(scope.type==='collection'){
    return items.filter(i=>String(i.collection||i.category||'').toLowerCase()===String(scope.collection||'').toLowerCase());
  }
  if(scope.type==='products'){
    const ids=new Set((scope.productIds||[]).map(String));
    return items.filter(i=>ids.has(String(i.id)));
  }
  return [];
}

function promoDiscount(promo, items){
  const eligible=promoEligibleItems(promo,items);
  const eligibleSubtotal=eligible.reduce((s,i)=>s+Number(i.price||0)*Number(i.quantity||1),0);
  if(eligibleSubtotal < Number(promo.minOrder||0)) return {discount:0,eligibleSubtotal};
  const discount=promo.type==='fixed'
    ? Math.min(Number(promo.value||0),eligibleSubtotal)
    : eligibleSubtotal*(Number(promo.value||0)/100);
  return {discount,eligibleSubtotal};
}

app.post('/api/promo/validate', async (req,res)=>{
  const code=String(req.body?.code||'').trim().toUpperCase();
  const items=Array.isArray(req.body?.items)?req.body.items:[];
  const promo=promoCodes.get(code);
  if(!promo || !promoIsCurrentlyActive(promo)) return res.status(404).json({valid:false,error:'Invalid or expired promo code.'});
  const {discount,eligibleSubtotal}=promoDiscount(promo,items);
  if(Number(promo.minOrder||0)>eligibleSubtotal) return res.status(400).json({valid:false,error:`Minimum eligible order is ₦${Number(promo.minOrder).toLocaleString()}.`});
  res.json({valid:true,...promo,discount,eligibleSubtotal});
});

app.post('/api/admin/promos', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  const body=req.body||{};
  const code=String(body.code||'').trim().toUpperCase();
  const type=body.type==='fixed'?'fixed':'percent';
  const value=Number(body.value);
  const scope=body.appliesTo||{type:'store'};
  if(!code || !Number.isFinite(value) || value<=0 || (type==='percent' && value>100)) return res.status(400).json({error:'Invalid promo.'});
  if(!['store','collection','products'].includes(scope.type)) return res.status(400).json({error:'Invalid promo scope.'});
  if(scope.type==='collection' && !String(scope.collection||'').trim()) return res.status(400).json({error:'Collection is required.'});
  if(scope.type==='products' && !Array.isArray(scope.productIds)) return res.status(400).json({error:'Product IDs are required.'});
  const promo={
    code,type,value,active:body.active!==false,
    startsAt:body.startsAt||null,endsAt:body.endsAt||null,
    minOrder:Math.max(0,Number(body.minOrder||0)),
    maxUses:body.maxUses==null||body.maxUses===''?null:Math.max(1,Number(body.maxUses)),
    used:0,
    appliesTo:{
      type:scope.type,
      collection:scope.type==='collection'?String(scope.collection):null,
      productIds:scope.type==='products'?[...new Set(scope.productIds.map(String))]:[]
    }
  };
  promoCodes.set(code,promo);
  res.json({ok:true,promo});
});

app.patch('/api/admin/promos/:code', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  const code=String(req.params.code||'').toUpperCase();
  const existing=promoCodes.get(code);
  if(!existing) return res.status(404).json({error:'Promo not found.'});
  const next={...existing,...(req.body||{}),code};
  if(req.body?.appliesTo) next.appliesTo={...existing.appliesTo,...req.body.appliesTo};
  promoCodes.set(code,next);
  res.json({ok:true,promo:next});
});

app.delete('/api/admin/promos/:code', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  const code=String(req.params.code||'').toUpperCase();
  promoCodes.delete(code);
  res.json({ok:true});
});

app.get('/api/admin/promos', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  res.json({promos:[...promoCodes.values()].map(p=>({...p,isCurrentlyActive:promoIsCurrentlyActive(p)}))});
});

app.get('/api/admin/inventory', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  try{
    const items=Array.isArray(catalog)?catalog.map(p=>({
      id:p.id,name:p.name,category:p.category,stock:Number(p.stock??0),
      lowStockThreshold:Number(p.lowStockThreshold??3),comingSoon:!!p.comingSoon
    })):[];
    res.json({items});
  }catch(e){res.status(500).json({error:'Unable to load inventory.'})}
});

app.get('/api/admin/restock-subscriptions', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  const subscriptions={};
  for(const [productId,emails] of restockSubscriptions.entries()){
    subscriptions[String(productId)]=Array.isArray(emails)?emails:[];
  }
  res.json({subscriptions});
});

app.get('/api/admin/support', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  try{return res.json({tickets:await listSupportTickets()});}
  catch(e){console.error('Admin support list error:',e);return res.status(500).json({error:'Unable to load support requests.'})}
});

app.post('/api/admin/support/:ticketId/reply', authenticate, async (req,res)=>{
  try{
    if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
    const ticket=await loadSupportTicket(req.params.ticketId);
    if(!ticket)return res.status(404).json({error:'Support ticket not found.'});
    if(String(ticket.status||'').toUpperCase()==='CLOSED')return res.status(400).json({error:'This ticket is closed.'});
    const message=String(req.body?.message||'').trim();
    if(!message)return res.status(400).json({error:'Message is required.'});
    const attachments=Array.isArray(req.body?.attachments)?req.body.attachments.slice(0,2).filter(a=>a&&String(a.dataUrl||'').startsWith('data:image/')).map(a=>({name:String(a.name||'').slice(0,120),type:String(a.type||'').slice(0,80),dataUrl:String(a.dataUrl||'').slice(0,230000)})):[];
    const reply={from:'ADMIN',message:message.slice(0,5000),attachments,createdAt:new Date().toISOString(),adminEmail:String(req.user.email||'').trim().toLowerCase()};
    ticket.replies=Array.isArray(ticket.replies)?ticket.replies:[];
    ticket.replies.push(reply);ticket.status='OPEN';ticket.updatedAt=reply.createdAt;
    await saveSupportTicket(ticket);
    if(ticket.email) await sendSupportEmail(ticket.email,ticket.subject,'STAYUNKNOWN has replied to your support ticket.',ticket).catch(e=>console.error('Support customer reply email error:',e));
    await createSupportNotification({uid:String(ticket.userId||ticket.uid||''),ticketId:ticket.id,title:'SUPPORT TICKET REPLY',message:'STAYUNKNOWN replied to your support ticket.',audience:'customer',orderNumber:ticket.orderNumber}).catch(()=>{});
    await sendPushNotification({
      uid: String(ticket.userId || ticket.uid || ''),
      title: 'SUPPORT TICKET REPLY',
      body: 'STAYUNKNOWN replied to your support ticket.',
      data: { type: 'support', ticketId: String(ticket.id || '') }
    }).catch(e=>console.error('Support push error:',e));
    return res.json({ok:true,ticket});
  }catch(e){console.error('Support admin reply error:',e);return res.status(500).json({error:'Unable to send reply.'})}
});

app.patch('/api/admin/support/:ticketId/status', authenticate, async (req,res)=>{
  try{
    if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
    const ticket=await loadSupportTicket(req.params.ticketId);
    if(!ticket)return res.status(404).json({error:'Support ticket not found.'});
    const status=String(req.body?.status||'OPEN').trim().toUpperCase();
    if(!['OPEN','CLOSED'].includes(status))return res.status(400).json({error:'Invalid ticket status.'});
    ticket.status=status;ticket.updatedAt=new Date().toISOString();
    await saveSupportTicket(ticket);
    if(ticket.userId) {
      await createSupportNotification({uid:String(ticket.userId),ticketId:ticket.id,title:`SUPPORT TICKET ${status}`,message:`Your support ticket is now ${status.toLowerCase()}.`,audience:'customer',orderNumber:ticket.orderNumber}).catch(()=>{});
      await sendPushNotification({
        uid: String(ticket.userId),
        title: `SUPPORT TICKET ${status}`,
        body: `Your support ticket is now ${status.toLowerCase()}.`,
        data: { type: 'support', ticketId: String(ticket.id || ''), status }
      }).catch(e=>console.error('Support status push error:',e));
    }
    return res.json({ok:true,ticket});
  }catch(e){console.error('Support status error:',e);return res.status(500).json({error:'Unable to update ticket.'})}
});

app.get('/api/admin/notifications', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  try{
    const firestore=initFirebase();
    if(!firestore)return res.status(503).json({error:'Firebase is not configured.'});
    const adminUids=await Promise.all(getAdminEmails().map(findUserUidByEmail));
    const uidSet=new Set(adminUids.filter(Boolean));
    const snapshot=await firestore.collection('notifications').get();
    const notifications=snapshot.docs.map(d=>({id:d.id,...d.data()})).filter(n=>String(n.audience||'')==='admin'||uidSet.has(String(n.uid||''))).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))).slice(0,100);
    return res.json({ok:true,notifications});
  }catch(e){console.error('Admin notification load error:',e);return res.status(500).json({error:'Unable to load notifications.'})}
});

app.patch('/api/admin/notifications/:notificationId/read', authenticate, async (req,res)=>{
  if(!req.user?.isAdmin) return res.status(403).json({error:'Admin only.'});
  try{
    const firestore=initFirebase();
    if(!firestore)return res.status(503).json({error:'Firebase is not configured.'});
    const ref=firestore.collection('notifications').doc(req.params.notificationId);
    const snap=await ref.get();
    if(!snap.exists)return res.status(404).json({error:'Notification not found.'});
    const n=snap.data()||{};
    const adminUids=new Set((await Promise.all(getAdminEmails().map(findUserUidByEmail))).filter(Boolean).map(String));
    if(String(n.audience||'')!=='admin'&&!adminUids.has(String(n.uid||'')))return res.status(403).json({error:'You are not allowed to update this notification.'});
    const readAt=new Date().toISOString();
    await ref.update({read:true,readAt});
    return res.json({ok:true,notification:{id:snap.id,...n,read:true,readAt}});
  }catch(e){console.error('Admin notification read error:',e);return res.status(500).json({error:'Unable to mark notification as read.'})}
});

// ---------- STAYUNKNOWN PRODUCT + COLLECTION MANAGER ----------
async function requireAdminUser(req,res){
  if(!req.user?.isAdmin){res.status(403).json({error:'Admin only.'});return false;}
  const firestore=initFirebase();
  if(!firestore){res.status(503).json({error:'Firebase is not configured.'});return false;}
  return firestore;
}

app.get('/api/admin/products', authenticate, async (req,res)=>{
  try{const firestore=await requireAdminUser(req,res);if(!firestore)return;res.json({products:await getMergedProducts({includeHidden:true})});}
  catch(e){console.error('Admin products load error:',e);res.status(500).json({error:'Unable to load products.'})}
});

function cleanProductPayload(body,id){
  const p=body||{};
  const images=Array.isArray(p.images)?p.images.map(x=>String(x||'').trim()).filter(Boolean).slice(0,2):[];
  const image=String(p.image||images[0]||'').trim();
  const image2=String(p.image2||images[1]||'').trim();
  if(image && !images.includes(image)) images.unshift(image);
  if(image2 && !images.includes(image2)) images.push(image2);
  const hiddenValue=p.hidden;
  const hidden=hiddenValue===true || hiddenValue===1 || String(hiddenValue||'').trim().toLowerCase()==='true';
  return {
    id:String(id||p.id||'').trim(),name:String(p.name||'').trim().slice(0,180),price:Number(p.price||0),image,image2,images:images.slice(0,2),description:String(p.description||'').trim().slice(0,3000),category:String(p.category||'').trim().slice(0,100),collection:String(p.collection||'').trim().slice(0,120),stock:Math.max(0,Math.floor(Number(p.stock||0))),lowStockThreshold:Math.max(0,Math.floor(Number(p.lowStockThreshold??3))),sizes:Array.isArray(p.sizes)?p.sizes.map(String).map(x=>x.trim()).filter(Boolean).slice(0,30):[],colors:Array.isArray(p.colors)?p.colors.map(String).map(x=>x.trim()).filter(Boolean).slice(0,30):[],tags:String(p.tags||'').trim().slice(0,500),drop:Boolean(p.drop),comingSoon:Boolean(p.comingSoon),hidden,visibleInStore:!hidden,updatedAt:new Date().toISOString()
  };
}

app.post('/api/admin/products', authenticate, async (req,res)=>{
  try{const firestore=await requireAdminUser(req,res);if(!firestore)return;const p=cleanProductPayload(req.body,req.body?.id||`product-${Date.now()}`);if(!p.name||!p.category||!Number.isFinite(p.price)||p.price<0)return res.status(400).json({error:'Name, category and valid price are required.'});const ref=firestore.collection('products').doc(p.id);if((await ref.get()).exists)return res.status(409).json({error:'Product ID already exists.'});await ref.set(p);invalidateCatalogCaches();res.json({ok:true,product:p});}
  catch(e){console.error('Create product error:',e);res.status(500).json({error:'Unable to create product.'})}
});

app.patch('/api/admin/products/:id', authenticate, async (req,res)=>{
  try{const firestore=await requireAdminUser(req,res);if(!firestore)return;const id=String(req.params.id||'').trim();const ref=firestore.collection('products').doc(id);const snap=await ref.get();const base=await findProduct(id);if(!base&&!snap.exists)return res.status(404).json({error:'Product not found.'});const p=cleanProductPayload({...base,...(snap.exists?snap.data():{}),...(req.body||{})},id);await ref.set(p,{merge:true});invalidateCatalogCaches();res.json({ok:true,product:p});}
  catch(e){console.error('Update product error:',e);res.status(500).json({error:'Unable to update product.'})}
});

app.get('/api/collections', async (_req,res)=>{
  try{
    const now=Date.now();
    if(publicCollectionsCache && now-publicCollectionsCacheAt<CATALOG_CACHE_MS)return res.json({collections:publicCollectionsCache.map(c=>({...c}))});
    if(publicCollectionsPromise)return res.json({collections:await publicCollectionsPromise});
    publicCollectionsPromise=(async()=>{
      const explicit=await getPublicCollectionDocs();
      const map=new Map();
      for(const c of explicit){
        const key=String(c.name||'').trim().toLocaleLowerCase();
        if(!key)continue;
        const productIds=Array.isArray(c.productIds)?c.productIds.map(String).filter(Boolean):[];
        map.set(key,{...c,productIds,productCount:Number.isFinite(Number(c.productCount))?Number(c.productCount):productIds.length});
      }
      // Also derive collection entries from product documents. This keeps a collection
      // discoverable when products were assigned by their collection field before the
      // dedicated collection document existed (or if metadata temporarily fails).
      const publicProducts=await getMergedProducts();
      for(const product of publicProducts){
        const name=String(product.collection||'').trim();
        if(!name)continue;
        const key=name.toLocaleLowerCase();
        if(!map.has(key))map.set(key,{id:`derived-${encodeURIComponent(name)}`,name,title:name,description:'',image:'',imageUrl:'',productIds:[],productCount:0,hidden:false,limited:false,order:9999});
        const entry=map.get(key);
        if(product.id&&!entry.productIds.includes(String(product.id)))entry.productIds.push(String(product.id));
        entry.productCount=entry.productIds.length;
      }
      const list=[...map.values()].filter(c=>c&&!c.hidden&&String(c.name||'').trim()).sort((a,b)=>Number(a.order||0)-Number(b.order||0)||String(a.name).localeCompare(String(b.name)));
      publicCollectionsCache=list;publicCollectionsCacheAt=Date.now();
      return list.map(c=>({...c}));
    })();
    try{return res.json({collections:await publicCollectionsPromise});}finally{publicCollectionsPromise=null}
  }catch(e){
    console.error('Collections load error:',e);
    if(publicCollectionsCache)return res.json({collections:publicCollectionsCache.map(c=>({...c}))});
    return res.status(200).json({collections:[]});
  }
});

app.get('/api/admin/collections', authenticate, async (req,res)=>{
  try{
    const firestore=await requireAdminUser(req,res);if(!firestore)return;
    const now=Date.now();
    if(adminCollectionsCache && now-adminCollectionsCacheAt<CATALOG_CACHE_MS){
      return res.json({collections:adminCollectionsCache.map(c=>({...c}))});
    }
    // Collections are metadata. Do NOT load the full product catalogue here.
    // The admin UI already requests /api/admin/products separately, and waiting
    // for products here was the source of the 2–8 second admin slowdown.
    const snap=await Promise.race([
      firestore.collection('collections').get(),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error('Firestore collections timeout')),2500))
    ]);
    const explicit=snap.docs.map(d=>normalizeCollectionRecord(d.data(),d.id));
    const list=explicit
      .filter(c=>String(c.name||'').trim())
      .map(c=>({...c,productIds:Array.isArray(c.productIds)?c.productIds.map(String):[]}))
      .sort((a,b)=>Number(a.order||0)-Number(b.order||0)||String(a.name).localeCompare(String(b.name)));
    adminCollectionsCache=list;adminCollectionsCacheAt=Date.now();
    return res.json({collections:list.map(c=>({...c}))});
  }catch(e){console.error('Admin collections load error:',e);res.status(500).json({error:'Unable to load collections.'})}
});

async function syncCollectionProducts(firestore,name,productIds,previousProductIds=[]){
  const ids=new Set((Array.isArray(productIds)?productIds:[]).map(String).filter(Boolean));
  const previous=new Set((Array.isArray(previousProductIds)?previousProductIds:[]).map(String).filter(Boolean));
  const batch=firestore.batch();
  const now=new Date().toISOString();
  for(const id of ids)batch.set(firestore.collection('products').doc(id),{id,collection:name,updatedAt:now},{merge:true});
  for(const id of previous){if(!ids.has(id))batch.set(firestore.collection('products').doc(id),{id,collection:'',updatedAt:now},{merge:true});}
  if(ids.size||previous.size)await batch.commit();
}

app.post('/api/admin/collections', authenticate, async (req,res)=>{
  try{const firestore=await requireAdminUser(req,res);if(!firestore)return;const name=String(req.body?.name||'').trim().slice(0,120);if(!name)return res.status(400).json({error:'Collection name is required.'});const productIds=Array.isArray(req.body?.productIds)?[...new Set(req.body.productIds.map(String).filter(Boolean))]:[];const id=`col-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;const collection={name,image:String(req.body?.image||'').trim(),description:String(req.body?.description||'').trim().slice(0,1000),order:Math.max(0,Number(req.body?.order||0)),hidden:false,limited:Boolean(req.body?.limited),productIds,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};await firestore.collection('collections').doc(id).set(collection);await syncCollectionProducts(firestore,name,productIds,[]);invalidateCatalogCaches();res.json({ok:true,collection:{id,...collection}});}
  catch(e){console.error('Create collection error:',e);res.status(500).json({error:'Unable to create collection.'})}
});

app.patch('/api/admin/collections/:id', authenticate, async (req,res)=>{
  try{const firestore=await requireAdminUser(req,res);if(!firestore)return;const id=String(req.params.id||'');const ref=firestore.collection('collections').doc(id);const snap=await ref.get();const old=snap.exists?(snap.data()||{}):{};const name=String(req.body?.name||old.name||'').trim().slice(0,120);if(!name)return res.status(400).json({error:'Collection name is required.'});if(!snap.exists && !id.startsWith('derived-'))return res.status(404).json({error:'Collection not found.'});const previousProductIds=Array.isArray(old.productIds)?old.productIds.map(String):[];const productIds=Array.isArray(req.body?.productIds)?[...new Set(req.body.productIds.map(String).filter(Boolean))]:previousProductIds;const next={...old,name,image:req.body?.image!==undefined?String(req.body.image||'').trim():old.image||'',description:req.body?.description!==undefined?String(req.body.description||'').trim().slice(0,1000):old.description||'',order:req.body?.order!==undefined?Math.max(0,Number(req.body.order||0)):Number(old.order||0),hidden:req.body?.hidden!==undefined?Boolean(req.body.hidden):Boolean(old.hidden),limited:req.body?.limited!==undefined?Boolean(req.body.limited):Boolean(old.limited),productIds,updatedAt:new Date().toISOString()};const targetId=snap.exists?id:`col-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;await firestore.collection('collections').doc(targetId).set(next,{merge:true});if(Array.isArray(req.body?.productIds))await syncCollectionProducts(firestore,name,productIds,previousProductIds);invalidateCatalogCaches();res.json({ok:true,collection:{id:targetId,...next}});}
  catch(e){console.error('Update collection error:',e);res.status(500).json({error:'Unable to update collection.'})}
});

app.delete('/api/admin/collections/:id', authenticate, async (req,res)=>{
  try{
    const firestore=await requireAdminUser(req,res);if(!firestore)return;
    const id=String(req.params.id||'');const ref=firestore.collection('collections').doc(id);const snap=await ref.get();
    let productIds=[];
    if(snap.exists){const data=snap.data()||{};productIds=Array.isArray(data.productIds)?data.productIds.map(String).filter(Boolean):[];await ref.delete();}
    if(productIds.length){const batch=firestore.batch();const now=new Date().toISOString();for(const productId of productIds)batch.set(firestore.collection('products').doc(productId),{id:productId,collection:'',updatedAt:now},{merge:true});await batch.commit();}
    invalidateCatalogCaches();res.json({ok:true});
  }catch(e){console.error('Delete collection error:',e);res.status(500).json({error:'Unable to delete collection.'})}
});

/* Start only after every route and middleware has been registered. */
const server = app.listen(Number(PORT), '0.0.0.0', () => {
  console.log(`STAYUNKNOWN backend running on 0.0.0.0:${PORT}`);
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
