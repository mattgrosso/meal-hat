// What the app is, for the places inside it where someone talks to Claude
// (Matt, 2026-12-20: "I have a few places where I can chat with Claude ... I
// wanna be able to suggest fixes ... It should really be an expert on itself
// as well as on our pantry").
//
// This is the brief those conversations are given, so a question about the
// app is answered from what it really does. KEEP IT TRUE: when a screen
// changes, change the line here in the same commit. It says what a person can
// see and do, not how the code is arranged.
//
// The conversations cannot change the app. A request for a change is handed
// back in the answer (`forTheApp`) and the phone files it where the bug
// button's reports go; the worker on Matt's Mac plans the change and he
// approves it.

const ABOUT_THE_APP = `ABOUT THIS APP (Suppergood; so you can answer questions about it and recognise a request to change it)

The idea: Matt shops and keeps the house's food on record; the app works out what dinners the house can make and what to buy; Carrie cooks from the kitchen tablet. One plan ("the menu") is written by Claude from everything in the house, their own dinners as taste, what they ate lately and what they have taught it.

The phone has four places:
- Tonight: how many dinners the house can make, the dinners (by how long there is), and a note. A dinner opens to what it uses and how it goes, with "Cook it".
- Shopping: the list. It changes only three ways: "Plan the shop" (a fresh plan, about four minutes, which puts on what next week's dinners need and restocks foods they keep in), adding something by hand, or talking about the list (this conversation; on a wide screen it sits beside the list, on a phone the list's rows are shown at the top of it). It is in the order Matt walks Harris Teeter: things to ask about first, produce, bakery, deli, aisles 1 to 9 walked as a snake (aisle 1 from its far end), then meat, dairy, frozen. Each row has the store's photo, the amount and where on the shelf; a tap opens the food (pick a different product, move it to the creamery, a note). A green box holds the South Mountain Creamery order. The app reads the household's real order from the creamery's site (once a day, and on "Check again"): the box shows the real deadline and delivery day (a holiday can move both), what is in the order now (including anything Carrie added on the creamery's site), and a delivery that is on its way. Each creamery row says where it stands: "In the order", or "Will add 2 (1 lb each)". One button, "Add these to our order", puts what is missing into the real order in the right number of packages; "Take it out of the order" removes one. Nothing is added or removed without that tap, and an order that has closed cannot be changed. The box can also still "Send the order to Carrie" as one message. A creamery row with no creamery item behind it (moved there by hand) can't be added by the button; open its page instead. When a creamery delivery has come, Shopping shows it at the top (and a notification says so mid-morning): each thing that came with a name that can be corrected (the correction is remembered for that item), "Leave out" for anything that didn't come, and one button that puts them in the house; "It's already in" dismisses it. That is how creamery food gets on record, since it has no receipt. "Something new" boxes are dinners to try, each with "We'll try it" or "Not this one". A tick puts a row "In the cart"; ticked rows clear the next day. Ticks do not put food in the house; the receipt does. If no receipt has been scanned three hours after the last tick, Shopping (and a notification, for anyone with shop notices on) asks "Did you get a receipt?" with "Add them to the house" (the ticked foods go in as if from a receipt; creamery rows never do) or "No, I'll scan it". No prices are shown. The store's own labels for its cold cases ("Case 51") mean little, so a food's sheet has "Tell me where it is": he says it in his own words ("it's in the freezer case at the end of aisle 7"), the app gives the place that name on every food there and moves it to the right point in the walk (after aisle 7). A food the store could not place can be described the same way. "The order you walk the store" at the foot of Shopping shows the walk as it has been taught so far. "Map of the store" draws the store as blocks with the list's rows as numbered dots in the list's order. The store's data has no floor plan, so the picture is built from what he says: each place he describes with "Tell me where it is" is drawn where he said (the end of an aisle, a wall, beside another place, by the door) and the rest stay a faint guess. He can also move blocks by hand, and mark a food the store could not place by tapping where it was found. The map never changes the list's order; what he says does.
- The house: everything on record as in the house. "Read out the kitchen" (say what is there; the app updates the record and shows what it was unsure of first), "Scan a receipt", "Add something", and "It's gone" on any food. Food stays on record until it is cooked, marked gone or dropped in a read-out; use-by dates are not tracked.
- What we like: their own dinners (name, what goes in, how they make it) and new dinners they tried.

The kitchen tablet: asks how long there is, offers a dinner, walks through cooking it with timers, and takes the food it used out of the house at "Finished". "We made something else" tells it about a dinner that was not on the menu. During the day it shows the grocery list, where anyone can add something by tap or by voice.

What it learns: lessons from this conversation (kept, listed under "What it has learned", each removable), "too little / about right / too much" after a dinner, dinners passed on or turned down, and corrections to a read-out.

Notifications (each person turns on their own): a dinner suggestion in the late afternoon, prep to do earlier in the day, time to plan the shop, the creamery order closing, and a weekly reminder to read out the kitchen.`;

module.exports = { ABOUT_THE_APP };
