// public/app.js
//
// S7 Build 2 — The browser script for the API testing unit.
//
// This is the script the HTML loads via <script type="module">.
// It does three things:
//   1. Grabs all DOM elements from the HTML by their IDs.
//   2. Imports the network adapter and the UI state manager
//      (served from src/client via /modules/).
//   3. Wires the Send button and the method selector. The actual
//      state management is delegated to the state manager — this
//      file is a thin wiring layer.

// --- Import modules ---
// The static handler serves src/client/* files under /modules/*.

import {createNetworkAdapter} from "../src/client/network-adapter.mjs";
import {createRetryAdapter} from "../src/client/retry-adapter.mjs";
import {createUiStateManager} from "../src/client/ui-states.mjs";

//Grab Dom Elements

const methodSelect = document.getElementById('method-select');
const urlInput = document.getElementById('url-input');
const bodyInput = document.getElementById('body-input');
const bodyRow = document.getElementById('body-row');
const sendButton = document.getElementById('send-button');
const cancelButton = document.getElementById('cancel-button');

// Response panel elements
const loadingEl = document.getElementById('loading-state');
const dataEl = document.getElementById('data-state');
const emptyEl = document.getElementById('empty-state');
const errorEl = document.getElementById('error-state');
const staleEl = document.getElementById('stale-indicator');
const staleTextEl = document.getElementById('stale-text');

// Elements inside the data (ready) state
const statusCodeEl = document.getElementById('status-code');
const statusTextEl = document.getElementById('status-text');
const headersSectionEl = document.getElementById('headers-section');
const headersListEl = document.getElementById('headers-list');
const responseBodyEl = document.getElementById('response-body');

// Elements inside the error state
const errorMessageEl = document.getElementById('error-message');
const errorRequestIdEl = document.getElementById('error-request-id');

// --- Create the network adapter ---
// timeoutMs: 8000ms — if the request takes longer, it's cancelled.
const networkAdapter = createNetworkAdapter({ timeoutMs: 8000 });
const adapter = createRetryAdapter({
    adapter: networkAdapter,
    maxRetries: 2,
    retryDelay: 200,
});

// Pass all element references so it can manage the five states.
const ui = createUiStateManager({
    loadingEl,
    dataEl,
    emptyEl,
    errorEl,
    staleEl,
    staleTextEl,
    statusCodeEl,
    statusTextEl,
    headersSectionEl,
    headersListEl,
    responseBodyEl,
    errorMessageEl,
    errorRequestIdEl,
});

//Cancellation and race handler
let currentController = null;
let requestSequence = 0;


// Method change handler
/**
 * Shows the body textarea only for methods that send a body
 * (POST and PUT). GET and DELETE hide it.
 */

function handleMethodChange() {

    const method = methodSelect.value;

    if (method === 'POST' || method === 'PUT') {
        bodyRow.hidden = false;
    } else {
        bodyRow.hidden = true;
    }
}

/**
 * Cancels the in-flight request by aborting the controller.
 * The adapter will reject with an AbortError, and the sequence
 * tracker in handleSend will ignore the stale result.
 */
function handleCancel() {
    if (currentController) {
        currentController.abort();
    }
}

/**
 * Reads the form, sends the request through the adapter,
 * and renders the response in the correct UI state.
 */
async function handleSend() {
    const method = methodSelect.value;
    const url = urlInput.value.trim();

    //Build the request
    const requestOptions = { method };

    // Add a body for POST and PUT if the user wrote one
    if ((method === 'POST' || method === 'PUT') && bodyInput.value.trim() !== '') {
        try {
            // Parse the body as JSON so the adapter can send it
            requestOptions.body = JSON.parse(bodyInput.value);
        } catch {
            // If the JSON is invalid, show an error
            ui.showError({
                error: {
                    status: 0,
                    code: 'invalid_body',
                    message: 'The request body is not valid JSON.',
                },
                requestId: 'n/a',
            });
            return;
        }
    }

    //Cancellation and sequence tracking
    // Cancel any previous in-flight request. This is the primary
    // defense against stale races (Lesson 9): the previous request
    // is aborted so its response never arrives.
    if (currentController) {
        currentController.abort();
    }

    //Create a new AbortController for this request
    currentController = new AbortController();

    //Increment the sequence controller
    // request this is — if a newer request starts before this one
    // returns, requestSequence will be greater than mySequence,
    // and this response is stale (ignored).
    const mySequence = ++requestSequence;

    //Pass the signal to the request
    requestOptions.signal = currentController.signal;

    // State 1: loading — show the spinner
    ui.showLoading();
    sendButton.disabled = true;
    cancelButton.hidden = false;

    //Send the request through the adapter
    const result = await adapter.request(url, requestOptions);

    // Check: is this still the latest request?
    // If requestSequence has moved past mySequence, a newer request
    // was sent. This response is stale — don't render it.
    if (mySequence !== requestSequence) {
        //Stale response - ignore it. The newer one will return
        cancelButton.hidden = true;
        sendButton.disabled = false;
        return;
    }

    //Re-enable the button
    sendButton.disabled = false;
    cancelButton.hidden = true;

    // Route to the correct state based on the adapter result
    if (result.ok) {
        if (result.data === null || result.data === undefined) {
            // State 2: empty — request succeeded but no body
            ui.showEmpty();
        } else {
            // State 3: ready — show the response
            // The adapter returns { ok: true, data, status, statusText,
            //                     headers, requestId }
            ui.showReady(result);
        }
    } else {
        // State 4: error — show the decoded error
        // If the error is a cancellation (user clicked Cancel),
        // don't show the error state — the user knows they cancelled.
        if (result.error?.code !== 'cancelled') {
            ui.showError(result);
        }
    }
}

// Wire up the listeners
methodSelect.addEventListener('change', handleMethodChange);
sendButton.addEventListener('click', handleSend);
cancelButton.addEventListener('click', handleCancel);

handleMethodChange();
handleSend();



















