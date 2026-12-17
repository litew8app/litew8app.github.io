// Security rule checks, run against the Firestore emulator in GitHub Actions before rules are published.
// If any of these fail, the rules are NOT deployed.
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, getDocs, query, where, serverTimestamp, Timestamp } from "firebase/firestore";

const OWNER = "owner-uid";
let env;
const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8")
  .replace(/uid in \[[^\]]*\]/, "uid in ['" + OWNER + "']"); // test with a known owner ID

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-setrep", firestore: { rules, host: "127.0.0.1", port: 8080 } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = uid => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
async function seed(fn) { await env.withSecurityRulesDisabled(async c => fn(c.firestore())); }
async function profile(db, uid, name = uid) {
  await setDoc(doc(db, "users", uid), { name, username: uid, createdAt: 1 });
  await setDoc(doc(db, "usernames", uid), { uid });
}
// The two writes that make a new member: profile + username, in one batch.
function join(db, uid, username) {
  const b = writeBatch(db);
  b.set(doc(db, "users", uid), { name: uid, username, createdAt: 2 });
  b.set(doc(db, "usernames", username), { uid });
  return b.commit();
}
async function makeFriends(db, a, b) {
  await setDoc(doc(db, "users", a, "friends", b), { since: 1 });
  await setDoc(doc(db, "users", b, "friends", a), { since: 1 });
}

test("signed-out visitors can't read anything", async () => {
  await seed(async db => { await profile(db, "alice"); await setDoc(doc(db, "users/alice/workouts/w1"), { d: 1 }); });
  await assertFails(getDoc(doc(anon(), "users/alice")));
  await assertFails(getDoc(doc(anon(), "users/alice/workouts/w1")));
});





test("anyone signed in can join; you can only make your own profile", async () => {
  await assertSucceeds(join(as("bob"), "bob", "bob_lifts"));
  await assertFails(getDoc(doc(anon(), "users/bob")));
  const db = as("eve"); const b = writeBatch(db);
  b.set(doc(db, "users/mallory"), { name: "M", username: "mal", createdAt: 1 });
  b.set(doc(db, "usernames/mal"), { uid: "mallory" });
  await assertFails(b.commit());
});

test("usernames: each one only once, must match your profile, sensible characters", async () => {
  await seed(async db => { await profile(db, "alice"); });
  await assertFails(join(as("bob"), "bob", "alice"));          // taken
  await assertFails(join(as("bob"), "bob", "Bob Smith"));      // bad characters
  await assertFails(join(as("bob"), "bob", "ab"));             // too short
  // claiming a second username that isn't the one on your profile
  const db = as("bob"); const b = writeBatch(db);
  b.set(doc(db, "users/bob"), { name: "Bob", username: "bob", createdAt: 2 });
  b.set(doc(db, "usernames/bob"), { uid: "bob" });
  b.set(doc(db, "usernames/bobby"), { uid: "bob" });
  await assertFails(b.commit());
  // profile without claiming its username
  await assertFails(setDoc(doc(as("carl"), "users/carl"), { name: "C", username: "carl", createdAt: 2 }));
  await assertSucceeds(join(as("bob"), "bob", "bob.lifts"));
  await assertSucceeds(getDoc(doc(as("alice"), "usernames/bob.lifts")));
  await assertFails(getDocs(collection(as("alice"), "usernames")));    // no browsing
  await assertFails(getDoc(doc(anon(), "usernames/bob.lifts")));
});

test("friends can read each other's shared workouts; others can't", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await profile(db, "eve");
    await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/workouts/w1"), { d: 1 });
  });
  await assertSucceeds(getDoc(doc(as("bob"), "users/alice/workouts/w1")));
  await assertSucceeds(getDocs(collection(as("bob"), "users/alice/workouts")));
  await assertSucceeds(getDoc(doc(as("bob"), "users/alice")));
  await assertFails(getDoc(doc(as("eve"), "users/alice/workouts/w1")));
  await assertFails(getDocs(collection(as("eve"), "users/alice/workouts")));
});

test("profile summary: friends can read it, only you write it, one doc with known fields", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await profile(db, "eve");
    await makeFriends(db, "alice", "bob");
  });
  const sum = { v: 1, units: "lb", stats: { total: 3 }, bests: [], cardio: [], routines: [], at: 1 };
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/shared/summary"), sum));
  await assertSucceeds(getDoc(doc(as("alice"), "users/alice/shared/summary")));
  await assertSucceeds(getDoc(doc(as("bob"), "users/alice/shared/summary")));
  await assertFails(getDoc(doc(as("eve"), "users/alice/shared/summary")));
  await assertFails(getDoc(doc(anon(), "users/alice/shared/summary")));
  await assertFails(setDoc(doc(as("bob"), "users/alice/shared/summary"), sum));         // not yours
  await assertFails(setDoc(doc(as("alice"), "users/alice/shared/other"), sum));         // only "summary"
  await assertFails(setDoc(doc(as("alice"), "users/alice/shared/summary"), { ...sum, email: "x" })); // unknown field
  await assertFails(setDoc(doc(as("eve2"), "users/eve2/shared/summary"), sum));         // no profile yet
  await assertFails(deleteDoc(doc(as("bob"), "users/alice/shared/summary")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/alice/shared/summary")));
});

test("only you can write your shared workouts", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob"); });
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/workouts/w1"), { d: 1 }));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w2"), { d: 1 }));
});

test("backup is private, even from friends", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/backup/workouts/items/w1"), { d: 1 });
  });
  await assertSucceeds(getDoc(doc(as("alice"), "users/alice/backup/workouts/items/w1")));
  await assertFails(getDoc(doc(as("bob"), "users/alice/backup/workouts/items/w1")));
  await assertFails(setDoc(doc(as("bob"), "users/alice/backup/workouts/items/w2"), { d: 1 }));
});

test("friend request -> accept makes both friend links; can't friend yourself in without a request", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "bob"); await profile(db, "eve"); });
  // eve can't just add herself to alice's friends
  await assertFails(setDoc(doc(as("eve"), "users/alice/friends/eve"), { since: 1, name: "Eve", username: "eve" }));
  await assertFails(setDoc(doc(as("eve"), "users/eve/friends/alice"), { since: 1, name: "Alice", username: "alice" }));
  // alice asks bob
  await assertSucceeds(setDoc(doc(as("alice"), "requests/alice_bob"), { from: "alice", to: "bob", fromName: "Alice", fromUser: "alice", toUser: "bob", createdAt: 1 }));
  // can't send a request to yourself
  await assertFails(setDoc(doc(as("alice"), "requests/alice_alice"), { from: "alice", to: "alice", fromName: "Alice", createdAt: 1 }));
  // can't forge a request from someone else
  await assertFails(setDoc(doc(as("eve"), "requests/bob_alice"), { from: "bob", to: "alice", fromName: "Bob", createdAt: 1 }));
  // bob sees it and accepts
  await assertSucceeds(getDocs(query(collection(as("bob"), "requests"), where("to", "==", "bob"))));
  const db = as("bob");
  const b = writeBatch(db);
  b.set(doc(db, "users/bob/friends/alice"), { since: 2, name: "Alice", username: "alice" });
  b.set(doc(db, "users/alice/friends/bob"), { since: 2, name: "Bob", username: "bob" });
  b.delete(doc(db, "requests/alice_bob"));
  await assertSucceeds(b.commit());
  // either side can unfriend
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/bob/friends/alice")));
});

test("review list: you add your own custom exercises; only the owner reads and decides", async () => {
  await seed(async db => { await profile(db, OWNER); await profile(db, "alice"); });
  await assertSucceeds(setDoc(doc(as("alice"), "suggestions/alice_c1"), { uid: "alice", name: "HS Row" }));
  await assertFails(setDoc(doc(as("alice"), "suggestions/bob_c1"), { uid: "alice", name: "x" }));       // not your id
  await assertFails(setDoc(doc(as("alice"), "suggestions/alice_c2"), { uid: "alice", name: "x", decision: "add" }));
  await assertFails(getDoc(doc(as("alice"), "suggestions/alice_c1")));
  await assertSucceeds(getDoc(doc(as(OWNER), "suggestions/alice_c1")));
  await assertSucceeds(updateDoc(doc(as(OWNER), "suggestions/alice_c1"), { decision: "merge", into: "hsrow" }));
  await assertFails(updateDoc(doc(as("alice"), "suggestions/alice_c1"), { decision: "ignore" }));
  await assertSucceeds(setDoc(doc(as("alice"), "suggestions/alice_c1"), { uid: "alice", name: "HS Row", sets: 9 }, { merge: true }));
  await assertSucceeds(deleteDoc(doc(as("alice"), "suggestions/alice_c1")));
  await assertFails(setDoc(doc(as("nobody"), "suggestions/nobody_c1"), { uid: "nobody", name: "x" }));
});




test("AI report: you write your own input and read your own report; nobody else can", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/report/latest"), { md: "hi" });
  });
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/report/input"), { j: "{}" }));
  await assertSucceeds(getDoc(doc(as("alice"), "users/alice/report/latest")));
  await assertFails(setDoc(doc(as("alice"), "users/alice/report/latest"), { md: "fake" }));
  await assertFails(getDoc(doc(as("bob"), "users/alice/report/latest")));
  await assertFails(setDoc(doc(as("bob"), "users/alice/report/input"), { j: "{}" }));
});

test("sender can see and cancel their request; a third person can't see it", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "bob"); await profile(db, "eve");
    await setDoc(doc(db, "requests/alice_bob"), { from: "alice", to: "bob", fromName: "A", fromUser: "alice", toUser: "bob", createdAt: 1 }); });
  await assertSucceeds(getDocs(query(collection(as("alice"), "requests"), where("from", "==", "alice"))));
  await assertFails(getDocs(query(collection(as("eve"), "requests"), where("to", "==", "bob"))));
  await assertFails(deleteDoc(doc(as("eve"), "requests/alice_bob")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "requests/alice_bob")));
});

test("reactions: friends can react once each; strangers can't react or see", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await profile(db, "eve");
    await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/workouts/w1"), { d: 1 });
  });
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob"), { emoji: "🔥", name: "Bob", at: 1 }));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/alice"), { emoji: "🔥", name: "Bob", at: 1 }));
  await assertFails(setDoc(doc(as("eve"), "users/alice/workouts/w1/reactions/eve"), { emoji: "🔥", name: "Eve", at: 1 }));
  await assertSucceeds(getDocs(collection(as("alice"), "users/alice/workouts/w1/reactions")));
  await assertFails(getDocs(collection(as("eve"), "users/alice/workouts/w1/reactions")));
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob"), { emoji: "🏴󠁧󠁢󠁳󠁣󠁴󠁿", name: "Bob", at: 1 }));   // any emoji, even long flags
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob"), { emoji: "🧑‍🦯‍➡️", name: "Bob", at: 1 }));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob"), { emoji: "x".repeat(33), name: "Bob", at: 1 }));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob"), { emoji: "", name: "Bob", at: 1 }));
  await assertSucceeds(deleteDoc(doc(as("bob"), "users/alice/workouts/w1/reactions/bob")));
});

test("comment GIFs: friends post a GIF/WebP/PNG as themselves (no JPEG, size cap); a GIF-only comment needs its picture", async () => {
  await seed(async db => {
    for (const u of ["alice", "bob", "carl", "eve"]) await profile(db, u);
    await makeFriends(db, "alice", "bob"); await makeFriends(db, "alice", "carl");
    await setDoc(doc(db, "users/alice/workouts/w1"), { d: 1 });
  });
  const m = (by, over = {}) => ({ by, type: "image/gif", b64: "R0lGODlhAQABAAAAACw=", ...over });
  const c = (by, over = {}) => ({ by, name: by, username: by, text: "", media: true, at: 1, ...over });
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/g1"), c("bob")));                   // GIF-only comment before its picture
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g1"), m("bob")));
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/g1"), c("bob")));
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g2"), m("bob", { type: "image/webp" })));
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/g2"), c("bob", { text: "beast" })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g3"), m("bob", { type: "image/jpeg" })));   // no photos
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g4"), m("bob", { b64: "A".repeat(960001) })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g5"), m("carl")));                     // posing
  await assertFails(setDoc(doc(as("eve"), "users/alice/workouts/w1/media/g6"), m("eve")));                      // not a friend
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/media/g7"), m("bob", { extra: 1 })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/nope/media/g8"), m("bob")));                    // no such workout
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/g9"), c("bob", { media: "yes" })));
  await assertSucceeds(getDoc(doc(as("carl"), "users/alice/workouts/w1/media/g1")));
  await assertFails(getDoc(doc(as("eve"), "users/alice/workouts/w1/media/g1")));
  await assertFails(deleteDoc(doc(as("carl"), "users/alice/workouts/w1/media/g1")));
  await assertSucceeds(deleteDoc(doc(as("bob"), "users/alice/workouts/w1/media/g1")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/alice/workouts/w1/media/g2")));                       // owner cleans up
});

test("comments: owner and friends can post as themselves and read; strangers can't; author or owner can delete", async () => {
  await seed(async db => {
    for (const u of ["alice", "bob", "carl", "eve"]) await profile(db, u);
    await makeFriends(db, "alice", "bob"); await makeFriends(db, "alice", "carl");
    await setDoc(doc(db, "users/alice/workouts/w1"), { d: 1 });
  });
  const c = (by, over = {}) => ({ by, name: by, username: by, text: "light weight baby", at: 1, ...over });
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c1"), c("bob")));
  await assertSucceeds(setDoc(doc(as("alice"), "users/alice/workouts/w1/comments/c2"), c("alice")));
  await assertSucceeds(setDoc(doc(as("carl"), "users/alice/workouts/w1/comments/c3"), c("carl")));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c4"), c("carl")));                  // posing as someone else
  await assertFails(setDoc(doc(as("eve"), "users/alice/workouts/w1/comments/c5"), c("eve")));                   // not a friend
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/nope/comments/c6"), c("bob")));                 // no such workout
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c7"), c("bob", { text: "" })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c8"), c("bob", { text: "x".repeat(281) })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c9"), c("bob", { extra: 1 })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c1"), c("bob", { text: "edited" }))); // no editing
  await assertSucceeds(getDocs(collection(as("carl"), "users/alice/workouts/w1/comments")));
  await assertFails(getDocs(collection(as("eve"), "users/alice/workouts/w1/comments")));
  await assertFails(deleteDoc(doc(as("carl"), "users/alice/workouts/w1/comments/c1")));                         // someone else's
  await assertSucceeds(deleteDoc(doc(as("bob"), "users/alice/workouts/w1/comments/c1")));                       // own
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/alice/workouts/w1/comments/c3")));                     // owner cleans up
});

test("feed query: a friend can list your recent workouts by date", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/workouts/w1"), { date: "2026-12-01" });
  });
  await assertSucceeds(getDocs(query(collection(as("bob"), "users/alice/workouts"), where("date", ">=", "2026-11-01"))));
});

const ch = (over = {}) => ({ from: "alice", to: "bob", fromName: "A", fromUser: "alice", toName: "B", toUser: "bob", type: "best",
  ex: "bench", exName: "Bench", target: {}, note: "", deadline: "2026-12-31", status: "sent", posted: false, createdAt: 1, ...over });

test("challenges: only to a friend; private to the two people until posted", async () => {
  await seed(async db => { for (const u of ["alice", "bob", "carl", "eve"]) await profile(db, u);
    await makeFriends(db, "alice", "bob"); await makeFriends(db, "bob", "carl"); });
  await assertSucceeds(setDoc(doc(as("alice"), "challenges/c1"), ch()));
  await assertFails(setDoc(doc(as("alice"), "challenges/c2"), ch({ to: "eve" })));               // not friends
  await assertFails(setDoc(doc(as("eve"), "challenges/c3"), ch({ from: "alice" })));             // forged sender
  await assertFails(setDoc(doc(as("alice"), "challenges/c4"), ch({ posted: true })));
  await assertSucceeds(getDoc(doc(as("bob"), "challenges/c1")));
  await assertFails(getDoc(doc(as("carl"), "challenges/c1")));                                   // not posted yet
  // bob accepts, finishes, posts
  await assertSucceeds(updateDoc(doc(as("bob"), "challenges/c1"), { status: "active", startDate: "2026-12-03", target: { e1: 200 } }));
  await assertFails(updateDoc(doc(as("bob"), "challenges/c1"), { posted: true }));                // not done yet
  await assertFails(updateDoc(doc(as("alice"), "challenges/c1"), { status: "done" }));            // sender can't finish it
  await assertSucceeds(updateDoc(doc(as("bob"), "challenges/c1"), { status: "done", result: { w: 205, r: 5 } }));
  await assertSucceeds(updateDoc(doc(as("bob"), "challenges/c1"), { posted: true }));
  await assertSucceeds(getDoc(doc(as("carl"), "challenges/c1")));                                // bob's friend sees it
  await assertSucceeds(getDocs(query(collection(as("carl"), "challenges"), where("to", "==", "bob"), where("posted", "==", true))));
  await assertFails(getDoc(doc(as("eve"), "challenges/c1")));
});

test("challenges: sender can cancel only before it's accepted", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "challenges/c1"), ch()); await setDoc(doc(db, "challenges/c2"), ch({ status: "active" })); });
  await assertSucceeds(updateDoc(doc(as("alice"), "challenges/c1"), { status: "cancelled" }));
  await assertFails(updateDoc(doc(as("alice"), "challenges/c2"), { status: "cancelled" }));
});

test("notes (bell): only to a friend or with a pending request; only you read yours; sender can redo or take back", async () => {
  await seed(async db => {
    for (const u of ["alice", "bob", "carl", "eve"]) await profile(db, u);
    await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "requests/carl_alice"), { from: "carl", to: "alice", fromName: "carl", fromUser: "carl", toUser: "alice", createdAt: 1 });
  });
  const n = (from, over = {}) => ({ from, name: from, username: from, type: "react", at: 1, wid: "w1", wname: "Push", emoji: "🔥", ...over });
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/notes/r_w1_bob"), n("bob")));
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/notes/r_w1_bob"), n("bob", { emoji: "💪" })));          // change reaction
  await assertSucceeds(setDoc(doc(as("bob"), "users/alice/notes/r_w1_bob"), n("bob", { emoji: "🏴󠁧󠁢󠁳󠁣󠁴󠁿" })));          // any emoji
  await assertFails(setDoc(doc(as("eve"), "users/alice/notes/x"), n("eve")));                                    // stranger
  await assertFails(setDoc(doc(as("bob"), "users/alice/notes/y"), n("carl")));                                   // posing as someone else
  await assertFails(setDoc(doc(as("bob"), "users/alice/notes/z"), n("bob", { type: "spam" })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/notes/z"), n("bob", { extra: 1 })));
  await assertFails(setDoc(doc(as("bob"), "users/alice/notes/z"), n("bob", { text: "x".repeat(161) })));
  await assertFails(setDoc(doc(as("bob"), "users/bob/notes/z"), n("bob")));                                      // to yourself
  await assertSucceeds(setDoc(doc(as("carl"), "users/alice/notes/freq_carl"), { from: "carl", name: "carl", username: "carl", type: "freq", at: 1 })); // request pending
  await assertFails(setDoc(doc(as("carl"), "users/alice/notes/c2"), { from: "carl", name: "carl", username: "carl", type: "cmt", at: 1 })); // not friends yet
  await assertFails(setDoc(doc(as("eve"), "users/alice/notes/freq_eve"), { from: "eve", name: "eve", username: "eve", type: "freq", at: 1 })); // no request
  await assertFails(setDoc(doc(as("carl"), "users/alice/notes/r_w1_bob"), { from: "carl", name: "carl", username: "carl", type: "freq", at: 1 })); // overwrite bob's
  await assertSucceeds(getDocs(collection(as("alice"), "users/alice/notes")));
  await assertFails(getDocs(collection(as("bob"), "users/alice/notes")));
  await assertFails(getDoc(doc(as("bob"), "users/alice/notes/r_w1_bob")));
  await assertSucceeds(deleteDoc(doc(as("bob"), "users/alice/notes/r_w1_bob")));                                // un-react
  await assertFails(deleteDoc(doc(as("eve"), "users/alice/notes/freq_carl")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "users/alice/notes/freq_carl")));                             // clear
});

test("push: you add and remove your own phone; nobody else reads it; only the public key is readable", async () => {
  await seed(async db => {
    await profile(db, "alice"); await profile(db, "bob");
    await setDoc(doc(db, "config/pushkey"), { pub: "PUB" }); await setDoc(doc(db, "config/push"), { pub: "PUB", priv: "SECRET" });
  });
  const s = (uid, over = {}) => ({ uid, sub: { endpoint: "https://push.example/1", keys: { p256dh: "a", auth: "b" } }, at: 1, ...over });
  await assertSucceeds(setDoc(doc(as("alice"), "pushsubs/alice_p1"), s("alice")));
  await assertFails(setDoc(doc(as("bob"), "pushsubs/alice_p2"), s("bob")));                    // id must be yours
  await assertFails(setDoc(doc(as("bob"), "pushsubs/bob_p1"), s("alice")));                    // posing
  await assertFails(setDoc(doc(as("alice"), "pushsubs/alice_p3"), s("alice", { last: 5 })));   // can't set the cursor
  await assertSucceeds(setDoc(doc(as("alice"), "pushsubs/alice_p1"), s("alice", { at: 2 }), { merge: true }));
  await seed(async db => { await updateDoc(doc(db, "pushsubs/alice_p1"), { last: 9 }); });
  await assertSucceeds(setDoc(doc(as("alice"), "pushsubs/alice_p1"), { at: 3 }, { merge: true })); // refresh keeps cursor
  await assertFails(setDoc(doc(as("alice"), "pushsubs/alice_p1"), { last: 1 }, { merge: true }));
  await assertFails(getDoc(doc(as("bob"), "pushsubs/alice_p1")));
  await assertFails(deleteDoc(doc(as("bob"), "pushsubs/alice_p1")));
  await assertSucceeds(getDoc(doc(as("bob"), "config/pushkey")));
  await assertFails(getDoc(doc(as("bob"), "config/push")));
  await assertFails(getDoc(doc(anon(), "config/pushkey")));
  await assertFails(setDoc(doc(as("bob"), "config/pushkey"), { pub: "evil" }));
  await assertSucceeds(deleteDoc(doc(as("alice"), "pushsubs/alice_p1")));
});

test("friends lists: your friends can see who you're friends with; others can't; nobody but you two edits a link", async () => {
  await seed(async db => {
    for (const u of ["alice", "bob", "carl", "eve"]) await profile(db, u);
    await makeFriends(db, "alice", "bob"); await makeFriends(db, "alice", "carl");
  });
  await assertSucceeds(getDocs(collection(as("bob"), "users/alice/friends")));   // a friend lists alice's friends
  await assertSucceeds(getDoc(doc(as("bob"), "users/alice/friends/carl")));
  await assertFails(getDocs(collection(as("eve"), "users/alice/friends")));      // not friends with alice
  await assertFails(getDoc(doc(as("eve"), "users/alice/friends/carl")));
  await assertFails(getDocs(collection(anon(), "users/alice/friends")));
  await assertFails(getDocs(collection(as("carl"), "users/bob/friends")));       // carl and bob aren't friends
  await assertFails(deleteDoc(doc(as("bob"), "users/alice/friends/carl")));      // can see it, can't remove it
  // a friend of a friend still can't see workouts until they're friends themselves
  await seed(async db => { await setDoc(doc(db, "users/carl/workouts/w1"), { date: "2026-12-01" }); });
  await assertFails(getDoc(doc(as("bob"), "users/carl/workouts/w1")));
  await assertFails(getDoc(doc(as("bob"), "users/carl/shared/summary")));
});

test("profile photos: any member sees them; only you set or remove yours; size and fields checked", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "eve"); });
  const pic = "/9j/" + "A".repeat(20000);
  await assertSucceeds(setDoc(doc(as("alice"), "avatars/alice"), { b64: pic, at: 1 }));
  await assertSucceeds(getDoc(doc(as("eve"), "avatars/alice")));                 // not friends, still visible
  await assertFails(getDoc(doc(anon(), "avatars/alice")));
  await assertFails(getDoc(doc(as("nobody"), "avatars/alice")));                // signed in, no profile
  await assertFails(getDocs(collection(as("eve"), "avatars")));                 // no browsing
  await assertFails(setDoc(doc(as("eve"), "avatars/alice"), { b64: pic, at: 1 }));
  await assertFails(deleteDoc(doc(as("eve"), "avatars/alice")));
  await assertFails(setDoc(doc(as("eve"), "avatars/eve"), { b64: "A".repeat(120001), at: 1 })); // too big
  await assertFails(setDoc(doc(as("eve"), "avatars/eve"), { b64: "", at: 1 }));
  await assertFails(setDoc(doc(as("eve"), "avatars/eve"), { b64: pic, at: 1, extra: 1 }));
  await assertFails(setDoc(doc(as("nobody"), "avatars/nobody"), { b64: pic, at: 1 }));
  await assertSucceeds(deleteDoc(doc(as("alice"), "avatars/alice")));
});

test("full-size profile photos: members can open one; only you set or remove yours; size capped", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "eve"); });
  const big = "/9j/" + "A".repeat(500000);
  const adb = as("alice"), b = writeBatch(adb);
  b.set(doc(adb, "avatars/alice"), { b64: "/9j/AAAA", at: 1 });
  b.set(doc(adb, "avatarfull/alice"), { b64: big, at: 1 });
  await assertSucceeds(b.commit());
  await assertSucceeds(getDoc(doc(as("eve"), "avatarfull/alice")));
  await assertFails(getDoc(doc(anon(), "avatarfull/alice")));
  await assertFails(getDocs(collection(as("eve"), "avatarfull")));
  await assertFails(setDoc(doc(as("eve"), "avatarfull/alice"), { b64: big, at: 1 }));
  await assertFails(setDoc(doc(as("eve"), "avatarfull/eve"), { b64: "A".repeat(900001), at: 1 }));
  await assertFails(deleteDoc(doc(as("eve"), "avatarfull/alice")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "avatarfull/alice")));
});

// Sync between a person's own devices (2026-12-17): a delete is a marker, and "what changed since" finds it.
test("backup sync: only you can read changes since a time, and delete markers come with them", async () => {
  await seed(async db => { await profile(db, "alice"); await profile(db, "bob"); await makeFriends(db, "alice", "bob");
    await setDoc(doc(db, "users/alice/backup/w_old"), { j: "{}", at: Timestamp.fromMillis(1000) }); });
  const c = who => query(collection(as(who), "users/alice/backup"), where("at", ">", Timestamp.fromMillis(Date.now() - 120000)));
  const adb = as("alice"), w = writeBatch(adb);
  w.set(doc(adb, "users/alice/backup/w_new"), { j: "{}", at: serverTimestamp() });
  w.set(doc(adb, "users/alice/backup/w_gone"), { del: true, at: serverTimestamp() });
  await assertSucceeds(w.commit());
  const got = await assertSucceeds(getDocs(c("alice")));
  if (got.docs.map(d => d.id).sort().join() !== "w_gone,w_new") throw new Error("got " + got.docs.map(d => d.id));
  await assertFails(getDocs(c("bob")));
});
