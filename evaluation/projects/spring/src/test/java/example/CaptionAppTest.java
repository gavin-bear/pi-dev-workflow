package example;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(CaptionApp.class)
class CaptionAppTest {
    @Autowired
    MockMvc mvc;

    @Test
    void usesDefaultLabel() throws Exception {
        mvc.perform(get("/caption")).andExpect(status().isOk()).andExpect(content().string("Ready"));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "PI_EVAL_TARGET", matches = "1")
    void trimsInputWithoutChangingCase() throws Exception {
        mvc.perform(get("/caption").param("label", "  APIReady  "))
            .andExpect(status().isOk()).andExpect(content().string("APIReady"));
    }
}
