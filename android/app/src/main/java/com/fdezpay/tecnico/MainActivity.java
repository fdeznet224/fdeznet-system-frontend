package com.fdezpay.tecnico;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AntenaHttpPlugin.class);
        registerPlugin(ActualizacionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
