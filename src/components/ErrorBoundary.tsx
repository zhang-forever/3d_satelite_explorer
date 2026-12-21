"use client";

import { Component, type ReactNode, type ErrorInfo } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

type ErrorBoundaryProps = {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
};

type ErrorBoundaryState = {
  hasError: boolean;
  error: Error | null;
};

export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    // No external reporter is configured; keep the trace in the server/client
    // logs so a production crash is still diagnosable.
    console.error("[ErrorBoundary]", error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="error-boundary-fallback"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "100vh",
            padding: "2rem",
            background: "#000000",
            color: "#f5f5f5",
            fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
            textAlign: "center",
            gap: "1rem"
          }}
        >
          <AlertTriangle
            size={48}
            style={{ color: "#fb7185", flexShrink: 0 }}
            aria-hidden="true"
          />
          <h1
            style={{
              fontSize: "1.5rem",
              fontWeight: 700,
              margin: 0,
              color: "#fde68a"
            }}
          >
            {this.props.fallbackTitle ?? "Something went wrong · 界面出现异常"}
          </h1>
          <p
            style={{
              maxWidth: 480,
              color: "#a3a3a3",
              lineHeight: 1.5,
              margin: 0
            }}
          >
            {this.props.fallbackMessage ??
              "An unexpected error occurred while rendering the 3D satellite explorer. Please try refreshing the page. 渲染三维卫星浏览器时发生意外错误，请刷新页面重试。"}
          </p>
          {this.state.error ? (
            <details
              style={{
                maxWidth: 600,
                width: "100%",
                marginTop: "0.5rem",
                textAlign: "left"
              }}
            >
              <summary
                style={{
                  cursor: "pointer",
                  color: "#a3a3a3",
                  fontSize: "0.8rem"
                }}
              >
                Technical details
              </summary>
              <pre
                style={{
                  marginTop: "0.5rem",
                  padding: "0.75rem",
                  borderRadius: 8,
                  background: "rgba(16, 16, 16, 0.92)",
                  border: "1px solid rgba(255, 255, 255, 0.14)",
                  color: "#fb7185",
                  fontSize: "0.75rem",
                  overflow: "auto",
                  maxHeight: 200
                }}
              >
                {this.state.error.message}
                {"\n"}
                {this.state.error.stack}
              </pre>
            </details>
          ) : null}
          <button
            type="button"
            onClick={this.handleReset}
            aria-label="Try again after error"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "0.5rem 1.25rem",
              borderRadius: 8,
              border: "1px solid rgba(251, 191, 36, 0.45)",
              background: "rgba(251, 191, 36, 0.14)",
              color: "#fbbf24",
              fontSize: "0.875rem",
              fontWeight: 600,
              cursor: "pointer",
              marginTop: "0.5rem"
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Try again · 重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
