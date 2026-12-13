package com.ultimaqueda.jogo;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * Inicialização do Última Queda com splash nativa da marca.
 * O jogo continua sendo carregado no WebView, sem alterar seus sistemas.
 */
public class MainActivity extends Activity {
    private WebView web;
    private View splash;
    private ProgressBar progress;
    private TextView status;
    private boolean paginaPronta = false;

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.rgb(7, 13, 24));
        getWindow().setNavigationBarColor(Color.rgb(7, 13, 24));

        FrameLayout root = new FrameLayout(this);

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 20, 40));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // mantém volume, sensibilidade e dados locais
        s.setMediaPlaybackRequiresUserGesture(false);

        splash = criarSplash();
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        root.addView(splash, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int valor) {
                if (progress != null) progress.setProgress(valor);
                if (status != null && !paginaPronta) {
                    status.setText(valor < 100 ? "PREPARANDO SUA PARTIDA  •  " + valor + "%" : "FINALIZANDO...");
                }
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!paginaPronta) {
                    paginaPronta = true;
                    splash.animate().alpha(0f).setDuration(420).withEndAction(() -> {
                        if (splash != null) splash.setVisibility(View.GONE);
                    }).start();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame() && status != null) {
                    status.setText("NÃO FOI POSSÍVEL ABRIR O JOGO");
                }
            }
        });

        web.loadUrl("file:///android_asset/ultima-queda.html");
    }

    private View criarSplash() {
        FrameLayout fundo = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[] { Color.rgb(5, 11, 22), Color.rgb(13, 27, 48), Color.rgb(4, 8, 17) });
        fundo.setBackground(bg);

        LinearLayout bloco = new LinearLayout(this);
        bloco.setOrientation(LinearLayout.VERTICAL);
        bloco.setGravity(Gravity.CENTER_HORIZONTAL);
        bloco.setPadding(dp(28), dp(30), dp(28), dp(30));

        TextView marca = new TextView(this);
        marca.setText("ÚLTIMA\nQUEDA");
        marca.setTextColor(Color.WHITE);
        marca.setTextSize(42);
        marca.setTypeface(Typeface.create("sans-serif-black", Typeface.BOLD_ITALIC));
        marca.setGravity(Gravity.CENTER);
        marca.setLetterSpacing(0.08f);

        TextView dono = new TextView(this);
        dono.setText("CIRILO APRESENTA");
        dono.setTextColor(Color.rgb(255, 151, 47));
        dono.setTextSize(12);
        dono.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
        dono.setLetterSpacing(0.24f);
        dono.setGravity(Gravity.CENTER);

        TextView frase = new TextView(this);
        frase.setText("UMA NOVA BATALHA COMEÇA");
        frase.setTextColor(Color.rgb(177, 196, 219));
        frase.setTextSize(10);
        frase.setLetterSpacing(0.16f);
        frase.setGravity(Gravity.CENTER);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgress(4);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.rgb(255, 132, 38)));
        progress.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.argb(65, 255, 255, 255)));

        status = new TextView(this);
        status.setText("INICIANDO ÚLTIMA QUEDA...");
        status.setTextColor(Color.rgb(202, 214, 230));
        status.setTextSize(10);
        status.setGravity(Gravity.CENTER);
        status.setLetterSpacing(0.12f);

        TextView rodape = new TextView(this);
        rodape.setText("DESENVOLVIDO POR CIRILO");
        rodape.setTextColor(Color.rgb(105, 126, 151));
        rodape.setTextSize(9);
        rodape.setLetterSpacing(0.18f);
        rodape.setGravity(Gravity.CENTER);

        bloco.addView(marca, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams donoLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        donoLp.topMargin = dp(12);
        bloco.addView(dono, donoLp);

        LinearLayout.LayoutParams fraseLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        fraseLp.topMargin = dp(9);
        bloco.addView(frase, fraseLp);

        LinearLayout.LayoutParams barraLp = new LinearLayout.LayoutParams(
                dp(250), dp(5));
        barraLp.topMargin = dp(34);
        bloco.addView(progress, barraLp);

        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        statusLp.topMargin = dp(12);
        bloco.addView(status, statusLp);

        FrameLayout.LayoutParams centro = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        fundo.addView(bloco, centro);

        FrameLayout.LayoutParams rodapeLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        rodapeLp.bottomMargin = dp(24);
        fundo.addView(rodape, rodapeLp);
        return fundo;
    }

    private int dp(int valor) {
        return (int) (valor * getResources().getDisplayMetrics().density + 0.5f);
    }

    @Override
    public void onWindowFocusChanged(boolean foco) {
        super.onWindowFocusChanged(foco);
        if (foco && web != null) web.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) { web.onPause(); web.pauseTimers(); }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) { web.onResume(); web.resumeTimers(); }
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
