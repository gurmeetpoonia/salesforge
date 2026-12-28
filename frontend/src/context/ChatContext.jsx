import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useAuth } from "./AuthContext";

const ChatContext = createContext(null);

export const getWelcomeMessage = (pathname = window.location.pathname) => {
    const path = pathname;
    if (path === '/' || path === '/landing') {
        return "Hi! I'm the SalesForge CRM assistant. Ask me how to find leads or manage your sales work.";
    }
    if (path.includes('admin')) {
        return "Hi! I can help with SalesForge admin pages and settings.";
    }
    if (path.includes('dashboard') || path.includes('my-dashboard') || path.includes('user-dashboard')) {
        return "Hi! Ask me about your SalesForge dashboard, leads, pipeline, or activities.";
    }
    return "Hi! I can help with SalesForge CRM. Ask me about this page or any CRM feature.";
};

const ChatState = ({ children, userId }) => {
    const [messages, setMessages] = useState(() => {
        try {
            if (userId) return [{ text: getWelcomeMessage(), sender: "bot" }];
            const saved = localStorage.getItem("chatHistory");
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    if (
                        parsed[0]?.sender === "bot" &&
                        parsed[0].text === "Hello! I can provide insights on Global System stats."
                    ) {
                        return [
                            { ...parsed[0], text: getWelcomeMessage() },
                            ...parsed.slice(1),
                        ];
                    }
                    return parsed;
                }
            }
            return [{ text: getWelcomeMessage(), sender: "bot" }];
        } catch {
            return [{ text: getWelcomeMessage(), sender: "bot" }];
        }
    });

    const [isOpen, setIsOpen] = useState(() => {
        try {
            return localStorage.getItem("chatIsOpen") === "true";
        } catch {
            return false;
        }
    });

    useEffect(() => {
        if (!userId) {
            localStorage.setItem("chatHistory", JSON.stringify(messages));
        }
    }, [messages, userId]);

    useEffect(() => {
        localStorage.setItem("chatIsOpen", String(isOpen));
    }, [isOpen]);

    const clearChat = useCallback(() => {
        setMessages([{ text: getWelcomeMessage(), sender: "bot" }]);
        if (!userId) localStorage.removeItem("chatHistory");
    }, [userId]);

    return (
        <ChatContext.Provider value={{ messages, setMessages, isOpen, setIsOpen, clearChat }}>
            {children}
        </ChatContext.Provider>
    );
};

export const ChatProvider = ({ children }) => {
    const { user } = useAuth();
    const userId = user?.id ? String(user.id) : null;
    return <ChatState key={userId || "guest"} userId={userId}>{children}</ChatState>;
};

export const useChat = () => useContext(ChatContext);
