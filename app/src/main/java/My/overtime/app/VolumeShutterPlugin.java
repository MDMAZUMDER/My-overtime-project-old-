package My.overtime.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VolumeShutter")
public class VolumeShutterPlugin extends Plugin {
    private static volatile boolean enabled = false;

    public static boolean isShutterEnabled() {
        return enabled;
    }

    public static void setShutterEnabled(boolean value) {
        enabled = value;
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean flag = call.getBoolean("enabled", false);
        enabled = Boolean.TRUE.equals(flag);
        call.resolve();
    }
}
