"use strict";

const Plugin = {
	onServerStart(api) {
		this.api = api;
	},

	// Remove the onMessageLogged approach - we'll use IRC events like chanmon

	shouldHighlight(user, msg, network) {
		// Get user's highlight settings
		const highlightKeywords = user.highlightKeywords || [];
		const highlightExceptions = user.highlightExceptions || [];
		
		// Always highlight if the user's nick is mentioned
		const userNick = network.nick.toLowerCase();
		const messageText = msg.text.toLowerCase();
		
		// Check if user's nick is mentioned
		const nickRegex = new RegExp(`\\b${this.escapeRegex(userNick)}\\b`, 'i');
		if (nickRegex.test(msg.text)) {
			// Check if this mention is in the exceptions list
			if (!this.matchesExceptions(msg.text, highlightExceptions)) {
				return true;
			}
		}

		// Check highlight keywords
		for (const keyword of highlightKeywords) {
			if (keyword.trim() === '') continue;
			
			const keywordRegex = new RegExp(`\\b${this.escapeRegex(keyword)}\\b`, 'i');
			if (keywordRegex.test(msg.text)) {
				// Check if this keyword match is in the exceptions list
				if (!this.matchesExceptions(msg.text, highlightExceptions)) {
					return true;
				}
			}
		}

		return false;
	},

	matchesExceptions(text, exceptions) {
		for (const exception of exceptions) {
			if (exception.trim() === '') continue;
			
			const exceptionRegex = new RegExp(`\\b${this.escapeRegex(exception)}\\b`, 'i');
			if (exceptionRegex.test(text)) {
				return true;
			}
		}
		return false;
	},

	escapeRegex(string) {
		return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	},

	createHighlightmonChannel(realClient, network, enabled) {
		console.log("HighlightMon: Creating new highlightmon channel...");
		
		try {
			// Use TheLounge's createChannel method with name without # prefix
			const highlightmonChannel = realClient.createChannel({
				name: "highlightmon",
				type: "channel", 
				topic: "Highlight Monitor - Local monitoring of highlighted messages"
			});
			
			console.log("HighlightMon: Channel created with ID:", highlightmonChannel.id);
			
			// Add channel using proper method
			let channelIndex = network.addChannel(highlightmonChannel);
			console.log("HighlightMon: Channel added at index:", channelIndex);
			
			// Create welcome message
			const welcomeMsg = {
				id: Math.random().toString(36).substr(2, 9),
				type: "message",
				text: "Welcome to Highlight Monitor! Monitoring is " + (enabled ? "ENABLED" : "DISABLED") + ". Highlighted messages will appear here automatically.",
				from: "highlightmon",
				time: new Date(),
				self: false,
				isLoggable: function() { return true; },
				toJSON: function() { return this; }
			};
			
			// Add message to channel
			highlightmonChannel.pushMessage(realClient, welcomeMsg);
			
			// Notify client about new channel
			if (realClient.manager && realClient.manager.sockets) {
				realClient.manager.sockets.to(realClient.id).emit("join", {
					network: network.uuid,
					chan: highlightmonChannel.getFilteredClone(realClient),
					index: channelIndex
				});
				console.log("HighlightMon: Join event sent to client");
			}
			
			return highlightmonChannel;
			
		} catch (error) {
			console.error("HighlightMon: Error creating channel:", error.message);
			throw error;
		}
	},

	setupAutomaticHighlightMonitoring(realClient, network, highlightmonChannel, state) {
		console.log("HighlightMon: Setting up automatic monitoring via IRC events...");
		
		// Try to hook into the IRC client's message events
		if (network.irc && network.irc.on) {
			console.log("HighlightMon: IRC client available, setting up message listener");
			
			// Hook into IRC PRIVMSG events (this is how IRC sends channel messages)
			network.irc.on("privmsg", (event) => {
				console.log("HighlightMon: IRC PRIVMSG received:", {
					target: event.target,
					nick: event.nick,
					message: event.message
				});
				
				if (state.enabled && event.target.startsWith('#') && event.target !== 'highlightmon') {
					// Create a mock message object for highlight checking
					const mockMsg = {
						text: event.message,
						from: { nick: event.nick },
						type: "message"
					};
					
					// Check if this message should be highlighted
					if (this.shouldHighlight(realClient, mockMsg, network)) {
						console.log("HighlightMon: Processing highlighted message");
						
						// Create monitored message from IRC event
						const monitoredMsg = {
							id: Math.random().toString(36).substr(2, 9),
							type: "message",
							text: `[${event.target}] <${event.nick}> ${event.message}`,
							from: "highlightmon",
							time: new Date(),
							self: false,
							highlight: true, // Mark as highlighted
							isLoggable: function() { return true; },
							toJSON: function() { return this; }
						};
						
						// Add to highlightmon channel
						highlightmonChannel.pushMessage(realClient, monitoredMsg);
						console.log("HighlightMon: Highlighted message added to channel");
					}
				}
			});
			
			// Also hook into ACTION events (for /me commands)
			network.irc.on("action", (event) => {
				console.log("HighlightMon: IRC ACTION received:", {
					target: event.target,
					nick: event.nick,
					message: event.message
				});
				
				if (state.enabled && event.target.startsWith('#') && event.target !== 'highlightmon') {
					// Create a mock message object for highlight checking
					const mockMsg = {
						text: event.message,
						from: { nick: event.nick },
						type: "action"
					};
					
					// Check if this message should be highlighted
					if (this.shouldHighlight(realClient, mockMsg, network)) {
						const monitoredMsg = {
							id: Math.random().toString(36).substr(2, 9),
							type: "message",
							text: `[${event.target}] * ${event.nick} ${event.message}`,
							from: "highlightmon",
							time: new Date(),
							self: false,
							highlight: true,
							isLoggable: function() { return true; },
							toJSON: function() { return this; }
						};
						
						highlightmonChannel.pushMessage(realClient, monitoredMsg);
						console.log("HighlightMon: Highlighted action added to channel");
					}
				}
			});
			
			console.log("HighlightMon: IRC event listeners set up successfully");
		} else {
			console.log("HighlightMon: IRC client not available for automatic monitoring");
		}
	}
};

// Plugin state - stores monitoring status per client/network
const pluginState = new Map();

// Command to toggle highlightmon on/off
const highlightmonCommand = {
	input: function (client, target, command, args) {
		console.log("HighlightMon: Command executed!");
		
		const network = target.network;
		const networkId = network.uuid;
		const realClient = client.client;
		const stateKey = `${realClient.id}-${networkId}`;
		
		// Initialize state if it doesn't exist
		if (!pluginState.has(stateKey)) {
			pluginState.set(stateKey, {
				enabled: false,
				client: realClient,
				network: network,
				channel: null,
				listenersSetup: false
			});
			console.log("HighlightMon: Created new state");
		}
		
		const state = pluginState.get(stateKey);
		
		// Toggle monitoring
		state.enabled = !state.enabled;
		console.log("HighlightMon: Monitoring is now:", state.enabled);
		
		// Check if highlightmon channel already exists (using name without # to avoid IRC conflicts)
		let highlightmonChannel = network.channels.find(chan => chan.name === "highlightmon");
		
		if (!highlightmonChannel) {
			console.log("HighlightMon: Creating new highlightmon channel...");
			
			try {
				highlightmonChannel = Plugin.createHighlightmonChannel(realClient, network, state.enabled);
				
				// Set up automatic monitoring using IRC event hooking (only if not already set up)
				if (!state.listenersSetup) {
					Plugin.setupAutomaticHighlightMonitoring(realClient, network, highlightmonChannel, state);
					state.listenersSetup = true;
					console.log("HighlightMon: Automatic monitoring set up for the first time");
				}
				
			} catch (error) {
				console.error("HighlightMon: Error creating channel:", error.message);
				client.runAsUser(`/echo HighlightMon: Error creating channel: ${error.message}`, target.chan.id);
				return true;
			}
		} else {
			console.log("HighlightMon: Using existing highlightmon channel");
			
			// If channel exists but listeners aren't set up, set them up now
			if (!state.listenersSetup) {
				Plugin.setupAutomaticHighlightMonitoring(realClient, network, highlightmonChannel, state);
				state.listenersSetup = true;
				console.log("HighlightMon: Set up automatic monitoring for existing channel");
			}
		}
		
		// Store channel reference
		state.channel = highlightmonChannel;
		
		// Show status
		const statusText = `HighlightMon: Monitoring is ${state.enabled ? 'ENABLED' : 'DISABLED'}. Highlighted messages will ${state.enabled ? 'automatically appear' : 'not appear'} in highlightmon.`;
		client.runAsUser(`/echo ${statusText}`, target.chan.id);
		
		console.log("HighlightMon: Command completed successfully");
		return true;
	},
	allowDisconnected: false
};

module.exports = {
	onServerStart: api => {
		console.log("HighlightMon plugin starting...");
		
		Plugin.onServerStart(api);
		
		// Add the main highlightmon command
		api.Commands.add("highlightmon", highlightmonCommand);
		
		console.log("HighlightMon plugin loaded successfully!");
		console.log("Usage:");
		console.log("  /highlightmon - Create highlightmon channel and toggle automatic monitoring");
		console.log("This plugin monitors highlighted messages via IRC event hooks!");
	}
};
