import { useState, useRef, useEffect, useCallback } from "react";
import {
    ArrowLeft,
    History,
    MessageSquarePlus,
    Pencil,
    Send,
    Trash2,
    X,
} from "lucide-react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../context/AuthContext";
import { getWelcomeMessage, useChat } from "../context/ChatContext";
import api from "../lib/api";

export default function ChatBot() {
    const location = useLocation();
    const { user } = useAuth();
    const { messages, setMessages, isOpen, setIsOpen } = useChat();
    const { theme } = useTheme();
    const darkMode = theme === "dark";
    const [input, setInput] = useState("");
    const [loading, setLoading] = useState(false);
    const [conversations, setConversations] = useState([]);
    const [activeConversationId, setActiveConversationId] = useState(null);
    const [libraryOpen, setLibraryOpen] = useState(false);
    const [libraryLoading, setLibraryLoading] = useState(false);
    const [editingMessageIndex, setEditingMessageIndex] = useState(null);
    const inputRef = useRef(null);
    const messagesEndRef = useRef(null);

    // 1. VISIBILITY CHECK (Blocklist approach)
    const hiddenPathnames = ['/login', '/signup', '/register', '/admin-login'];
    const isHidden = hiddenPathnames.includes(location.pathname);

    // 2. CONTEXT LOGIC
    const getContext = () => {
        if (location.pathname === '/') return 'landing';
        if (location.pathname.includes('my-dashboard') || location.pathname.includes('user-dashboard')) return 'user';
        return 'global';
    };
    const context = getContext();

    const loadConversations = useCallback(async () => {
        if (!user?.id) return;
        setLibraryLoading(true);
        try {
            const response = await api.get("/chat/conversations");
            setConversations(response.data?.data || []);
        } catch {
            toast.error("Could not load your saved conversations.");
        } finally {
            setLibraryLoading(false);
        }
    }, [user?.id]);

    useEffect(() => {
        setConversations([]);
        setActiveConversationId(null);
        setLibraryOpen(false);
        loadConversations();
    }, [loadConversations]);

    const saveConversation = async (nextMessages, conversationId = activeConversationId) => {
        if (!user) return conversationId;
        const response = conversationId
            ? await api.patch(`/chat/conversations/${conversationId}`, { messages: nextMessages })
            : await api.post("/chat/conversations", { messages: nextMessages });
        const conversation = response.data?.data;
        if (!conversation?.id) throw new Error("The saved conversation response was incomplete.");

        setActiveConversationId(conversation.id);
        setConversations((current) => [
            {
                id: conversation.id,
                title: conversation.title,
                createdAt: conversation.createdAt,
                updatedAt: conversation.updatedAt,
            },
            ...current.filter((item) => item.id !== conversation.id),
        ]);
        return conversation.id;
    };

    const startNewChat = () => {
        setMessages([{ text: getWelcomeMessage(location.pathname), sender: "bot" }]);
        setActiveConversationId(null);
        setEditingMessageIndex(null);
        setInput("");
        setLibraryOpen(false);
    };

    const openConversation = async (conversationId) => {
        try {
            const response = await api.get(`/chat/conversations/${conversationId}`);
            const conversation = response.data?.data;
            if (!conversation || !Array.isArray(conversation.messages)) {
                throw new Error("The saved conversation was incomplete.");
            }
            setMessages(conversation.messages);
            setActiveConversationId(conversation.id);
            setEditingMessageIndex(null);
            setLibraryOpen(false);
        } catch {
            toast.error("Could not open that conversation.");
        }
    };

    const deleteConversation = async (conversation) => {
        if (!window.confirm(`Delete "${conversation.title}"? This cannot be undone.`)) return;
        try {
            await api.delete(`/chat/conversations/${conversation.id}`);
            setConversations((current) => current.filter((item) => item.id !== conversation.id));
            if (activeConversationId === conversation.id) startNewChat();
            toast.success("Conversation deleted.");
        } catch {
            toast.error("Could not delete that conversation.");
        }
    };

    // Scroll Logic
    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    };

    // 3. ALL HOOKS CALLED UNCONDITIONALLY
    useEffect(() => {
        if (!isHidden) {
            scrollToBottom();
        }
    }, [messages, isOpen, isHidden]);

    // 4. EARLY RETURN - AFTER all hooks
    if (isHidden) {
        return null;
    }

    // 5. SEND MESSAGE LOGIC
    const handleSend = async () => {
        if (loading || !input.trim()) return;

        const userMessage = input.trim();
        const baseMessages = editingMessageIndex === null
            ? messages
            : messages.slice(0, editingMessageIndex);
        const nextMessages = [...baseMessages, { text: userMessage, sender: "user" }];
        const requestHistory = baseMessages.map((message) => ({
            text: message.text,
            sender: message.sender,
        }));
        setMessages(nextMessages);
        setInput("");
        setEditingMessageIndex(null);
        setLoading(true);

        let conversationId = activeConversationId;
        if (user) {
            try {
                conversationId = await saveConversation(nextMessages, conversationId);
            } catch {
                toast.error("Your message could not be saved to your account.");
            }
        }

        let finalMessages = nextMessages;
        try {
            const userId = user ? String(user.id) : null;
            const requestPayload = {
                message: userMessage,
                history: requestHistory,
                context,
                pathname: location.pathname,
                userId
            };

            const response = await api.post("/ai/chat", requestPayload);

            const botReply = response.data?.data?.reply || response.data?.reply || "I received a response, but it was empty.";

            finalMessages = [...nextMessages, { text: botReply, sender: "bot" }];
            setMessages(finalMessages);
        } catch (error) {
            const status = error?.normalized?.status || error?.response?.status;
            const errorMessage = status === 503
                ? "The AI service is unavailable right now. Please try again later or contact your administrator."
                : status === 429
                    ? "The AI service is busy. Please wait a moment and try again."
                    : !error?.response
                        ? "I couldn't connect to the server. Check your connection and try again."
                        : "I couldn't generate a reply right now. Please try again.";
            finalMessages = [...nextMessages, { text: errorMessage, sender: "bot" }];
            setMessages(finalMessages);
        } finally {
            if (user) {
                try {
                    await saveConversation(finalMessages, conversationId);
                } catch {
                    toast.error("The reply is shown, but this conversation could not be saved.");
                }
            }
            setLoading(false);
        }
    };

    return (
        <div className="fixed bottom-4 left-4 right-4 z-50 flex flex-col items-end font-sans sm:bottom-6 sm:left-auto sm:right-6">
            {/* Chat Window */}
            {isOpen && (
                <div className={`mb-2 w-full sm:mb-4 sm:w-80 md:w-96 h-[min(500px,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] rounded-xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom-5 fade-in duration-300 flex flex-col border transition-colors duration-300 ${darkMode ? "border-gray-700 bg-slate-900" : "border-gray-100 bg-white"}`}>

                    {/* Header */}
                    <div className="bg-[#2DD4BF] h-32 shrink-0 relative flex justify-center items-center">
                        <div className="absolute top-4 right-4 flex gap-1">
                            <button
                                onClick={startNewChat}
                                className="text-white hover:bg-white/20 p-1 rounded transition-colors"
                                aria-label="New Chat"
                                title="New Chat"
                            >
                                <MessageSquarePlus className="w-5 h-5" />
                            </button>
                            <button
                                onClick={() => {
                                    const opening = !libraryOpen;
                                    setLibraryOpen(opening);
                                    if (opening) loadConversations();
                                }}
                                disabled={!user}
                                className="text-white hover:bg-white/20 disabled:opacity-50 p-1 rounded transition-colors"
                                aria-label="Saved chats"
                                title={user ? "Saved chats" : "Sign in to save and view chats"}
                            >
                                <History className="w-5 h-5" />
                            </button>
                            <button
                                onClick={() => setIsOpen(false)}
                                className="text-white hover:bg-white/20 p-1 rounded transition-colors"
                                aria-label="Close"
                                title="Close"
                            >
                                <X className="w-6 h-6" />
                            </button>
                        </div>

                        {/* Logo Container (White Oval) */}
                        <div className="bg-white px-6 py-2 rounded-full shadow-sm">
                            <img
                                src="/uptoskills-logo.png"
                                alt="Uptoskills"
                                className="h-6 object-contain"
                                onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.style.display = 'none';
                                    e.target.parentNode.innerText = 'UPTOSKILLS';
                                    e.target.parentNode.className = "bg-white px-6 py-2 rounded-full shadow-sm text-[#2DD4BF] font-bold text-lg tracking-wide";
                                }}
                            />
                        </div>
                    </div>

                    {/* Messages Area */}
                    <div className={`min-h-0 flex-1 overflow-y-auto p-4 flex flex-col gap-4 transition-colors duration-300 ${darkMode ? "bg-slate-900" : "bg-white"}`}>
                        {libraryOpen ? (
                            <>
                                <div className="flex items-center justify-between">
                                    <div>
                                        <p className={`text-sm font-semibold ${darkMode ? "text-white" : "text-gray-900"}`}>Saved conversations</p>
                                        <p className={`text-xs ${darkMode ? "text-gray-400" : "text-gray-500"}`}>Synced to your SalesForge account</p>
                                    </div>
                                    <button
                                        onClick={() => setLibraryOpen(false)}
                                        className={`rounded p-1 ${darkMode ? "text-gray-300 hover:bg-slate-800" : "text-gray-600 hover:bg-gray-100"}`}
                                        aria-label="Back to chat"
                                    >
                                        <ArrowLeft className="h-4 w-4" />
                                    </button>
                                </div>
                                {libraryLoading ? (
                                    <p className={`text-sm ${darkMode ? "text-gray-400" : "text-gray-500"}`}>Loading conversations...</p>
                                ) : conversations.length === 0 ? (
                                    <p className={`text-sm ${darkMode ? "text-gray-400" : "text-gray-500"}`}>Your saved conversations will appear here.</p>
                                ) : conversations.map((conversation) => (
                                    <div
                                        key={conversation.id}
                                        className={`flex items-center gap-2 rounded-xl border p-2 ${activeConversationId === conversation.id ? "border-[#2DD4BF]" : darkMode ? "border-slate-700" : "border-gray-200"}`}
                                    >
                                        <button
                                            onClick={() => openConversation(conversation.id)}
                                            className={`min-w-0 flex-1 text-left ${darkMode ? "text-gray-100 hover:text-[#2DD4BF]" : "text-gray-800 hover:text-teal-700"}`}
                                        >
                                            <span className="block truncate text-sm font-medium">{conversation.title}</span>
                                            <span className={`block text-xs ${darkMode ? "text-gray-400" : "text-gray-500"}`}>
                                                {new Date(conversation.updatedAt).toLocaleString()}
                                            </span>
                                        </button>
                                        <button
                                            onClick={() => deleteConversation(conversation)}
                                            className="rounded p-1 text-gray-400 hover:bg-red-500/10 hover:text-red-500"
                                            aria-label={`Delete ${conversation.title}`}
                                            title="Delete conversation"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    </div>
                                ))}
                            </>
                        ) : (
                            <>
                                {messages.map((msg, idx) => (
                                    <div
                                        key={`${idx}-${msg.sender}`}
                                        className={`flex gap-3 max-w-[95%] ${msg.sender === "user" ? "self-end flex-row-reverse" : "self-start"}`}
                                    >
                                        {msg.sender === "bot" && (
                                            <div className="w-8 h-8 shrink-0">
                                                <img src="/robot.png" alt="Bot" className="w-full h-full object-contain" />
                                            </div>
                                        )}
                                        <div className="flex min-w-0 flex-col gap-1">
                                            <div
                                                className={`p-3 text-sm leading-relaxed rounded-2xl ${msg.sender === "user"
                                                    ? "bg-[#2DD4BF] text-white rounded-br-sm shadow-md"
                                                    : `${darkMode ? "bg-slate-800 text-slate-100" : "bg-gray-100 text-gray-800"} font-medium whitespace-pre-wrap break-words`
                                                    }`}
                                            >
                                                {msg.text}
                                            </div>
                                            {msg.sender === "user" && user && (
                                                <button
                                                    onClick={() => {
                                                        setEditingMessageIndex(idx);
                                                        setInput(msg.text);
                                                        inputRef.current?.focus();
                                                    }}
                                                    className={`self-end inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${darkMode ? "text-gray-400 hover:bg-slate-800 hover:text-white" : "text-gray-500 hover:bg-gray-100 hover:text-gray-900"}`}
                                                    aria-label={`Edit message: ${msg.text}`}
                                                >
                                                    <Pencil className="h-3 w-3" />
                                                    Edit
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}

                                {loading && (
                                    <div className="flex gap-3 self-start" role="status" aria-live="polite">
                                        <div className="w-8 h-8 shrink-0">
                                            <img src="/robot.png" alt="Bot" className="w-full h-full object-contain opacity-50" />
                                        </div>
                                        <div className={`text-xs px-3 py-2 rounded-full animate-pulse ${darkMode ? "bg-slate-800 text-slate-300" : "bg-gray-100 text-gray-500"}`}>
                                            Typing...
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                        <div ref={messagesEndRef} />
                    </div>

                    {/* Input Area */}
                    {!libraryOpen && <div className={`shrink-0 p-4 transition-colors duration-300 ${darkMode ? "bg-slate-900" : "bg-white"}`}>
                        {editingMessageIndex !== null && (
                            <div className="mb-2 flex items-center justify-between text-xs text-[#2DD4BF]">
                                <span>Editing your message. Sending it will update this conversation.</span>
                                <button
                                    onClick={() => {
                                        setEditingMessageIndex(null);
                                        setInput("");
                                    }}
                                    className="underline"
                                >
                                    Cancel
                                </button>
                            </div>
                        )}
                        <div className="relative flex items-center">
                            <input
                                ref={inputRef}
                                type="text"
                                placeholder="Type here......."
                                aria-label="Chat message"
                                className={`w-full pl-4 pr-12 py-3 border rounded-full text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[#2DD4BF] focus:border-transparent transition-colors duration-300 ${darkMode ? "bg-slate-800 border-slate-700 text-white placeholder-gray-400" : "bg-white border-gray-300 text-gray-900 placeholder-gray-400"}`}
                                value={input}
                                onChange={(e) => setInput(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleSend()}
                            />
                            <button
                                onClick={handleSend}
                                disabled={loading || !input.trim()}
                                aria-label="Send message"
                                className={`absolute right-2 p-2 transition-colors disabled:opacity-50 ${darkMode ? "text-slate-200 hover:text-[#2DD4BF]" : "text-black hover:text-[#2DD4BF]"}`}
                            >
                                <Send className="w-5 h-5 fill-current" />
                            </button>
                        </div>
                        {/* Bottom Bar Indicator (iOS style) */}
                        <div className="flex justify-center mt-4">
                            <div className="w-1/3 h-1.5 bg-[#2DD4BF] rounded-full opacity-80"></div>
                        </div>
                    </div>}
                </div>
            )}

            {/* Toggle Button */}
            {!isOpen && (
                <button
                    onClick={() => setIsOpen(true)}
                    className="group relative w-20 h-20 transition-transform hover:scale-105 active:scale-95 focus:outline-none"
                    title="Ask AI"
                >
                    <img
                        src="/robot.png"
                        alt="Ask AI"
                        className="w-full h-full object-contain drop-shadow-xl"
                        onError={(e) => {
                            e.target.onerror = null;
                            e.target.style.display = 'none';
                            e.target.parentNode.innerHTML = '<div class="w-16 h-16 bg-[#2DD4BF] rounded-full shadow-xl flex items-center justify-center"><svg class="w-8 h-8 text-white" fill="currentColor" viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg></div>';
                        }}
                    />
                </button>
            )}
        </div>
    );
}
